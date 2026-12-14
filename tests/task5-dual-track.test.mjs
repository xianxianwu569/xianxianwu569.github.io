/**
 * Task 5 验收测试：后台双轨状态机（1/3/7/15 & 1/7/30）、连续 2 次独立全对清出池、
 * 考前压缩（30→15）、踩坑附例退回、A 病闪卡流转与撤销回滚、防积压调度、C 病统计。
 */
import assert from 'node:assert/strict';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

// 轻量 localStorage shim（供设置与纯计算打卡单测使用）
const _ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (_ls.has(k) ? _ls.get(k) : null),
  setItem: (k, v) => _ls.set(k, String(v)),
  removeItem: (k) => _ls.delete(k),
  clear: () => _ls.clear(),
};

const { db } = await import('../src/core/db.js');
const { DAY, startOfDay } = await import('../src/core/review.js');
const { DEPRECATED_ALIAS_FIELDS } = await import('../src/core/review-enroll.js');
const { undoLastCheckin } = await import('../src/core/review-undo.js');
const { saveQuickConceptCard, saveQuickMistakeCard } = await import('../src/core/quick-capture.js');
const {
  TRACK_MEMORY,
  TRACK_RETRIEVAL,
  MEMORY_OFFSETS,
  RETRIEVAL_OFFSETS,
  RETRIEVAL_SPRINT_OFFSETS,
  getTrackOffsets,
  getEffectiveNextDue,
  isDualTrackDue,
  stepMemoryTrack,
  stepRetrievalTrack,
  passRetrievalReview,
  failRetrievalReview,
  resetProblemByPitfallExample,
  passMemoryCard,
  failMemoryCard,
  buildAntiBacklogQueue,
  computeCPathologyStats,
  recordPureCalcCheckin,
  renderCPathologyTrendSvg,
} = await import('../src/core/dual-track-review.js');

await db.init();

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

function assertNoDeprecatedAliases(rec) {
  for (const k of DEPRECATED_ALIAS_FIELDS) {
    assert.equal(k in rec, false, `严禁写入历史别名字段 ${k}`);
  }
}

// 固定基准日（本地 00:00:00）
const BASE_DAY = startOfDay(new Date(2026, 11, 1, 10, 0, 0).getTime());

console.log('\n[1] 记忆轨（1/3/7/15 天 · A 病闪卡）与跨天边界');

await t('记忆轨阶梯常量严格为 [1, 3, 7, 15]，检索轨为 [1, 7, 30] / 冲刺 [1, 7, 15]', async () => {
  assert.deepEqual(MEMORY_OFFSETS, [1, 3, 7, 15]);
  assert.deepEqual(RETRIEVAL_OFFSETS, [1, 7, 30]);
  assert.deepEqual(RETRIEVAL_SPRINT_OFFSETS, [1, 7, 15]);
  assert.deepEqual(getTrackOffsets(TRACK_MEMORY), [1, 3, 7, 15]);
  assert.deepEqual(getTrackOffsets(TRACK_RETRIEVAL, { examSprint: false }), [1, 7, 30]);
  assert.deepEqual(getTrackOffsets(TRACK_RETRIEVAL, { examSprint: true }), [1, 7, 15]);
});

await t('记忆轨 4 轮推进：1→3→7→15 全通后自动归档（mastered=true, nextDue=null）', async () => {
  let rec = {
    id: 'mem-1',
    reviewTrack: TRACK_MEMORY,
    round: 0,
    totalRounds: 4,
    startAt: BASE_DAY,
    nextDue: BASE_DAY + 1 * DAY,
    isReserve: false,
    inReview: true,
    reviewStatus: 'active',
    mastered: false,
    history: [],
  };

  // 第 1 轮（Day 1）过关 → 排 Day 3
  const r1 = stepMemoryTrack(rec, 'pass', BASE_DAY + 1 * DAY + 3600_000);
  assert.equal(r1.record.round, 1);
  assert.equal(r1.record.nextDue, BASE_DAY + 3 * DAY);
  assert.equal(r1.graduated, false);
  assertNoDeprecatedAliases(r1.record);

  // 第 2 轮（Day 3）过关 → 排 Day 7
  const r2 = stepMemoryTrack(r1.record, 'pass', BASE_DAY + 3 * DAY + 3600_000);
  assert.equal(r2.record.round, 2);
  assert.equal(r2.record.nextDue, BASE_DAY + 7 * DAY);

  // 第 3 轮（Day 7）过关 → 排 Day 15
  const r3 = stepMemoryTrack(r2.record, 'pass', BASE_DAY + 7 * DAY + 3600_000);
  assert.equal(r3.record.round, 3);
  assert.equal(r3.record.nextDue, BASE_DAY + 15 * DAY);

  // 第 4 轮（Day 15）过关 → 毕业归档
  const r4 = stepMemoryTrack(r3.record, 'pass', BASE_DAY + 15 * DAY + 3600_000);
  assert.equal(r4.record.round, 4);
  assert.equal(r4.record.nextDue, null);
  assert.equal(r4.record.mastered, true);
  assert.equal(r4.record.inReview, false);
  assert.equal(r4.record.reviewStatus, 'graduated');
  assert.equal(r4.graduated, true);
});

await t('记忆轨卡壳退回 Day 1，并清空连胜计数', async () => {
  const rec = {
    id: 'mem-fail',
    reviewTrack: TRACK_MEMORY,
    round: 2,
    totalRounds: 4,
    startAt: BASE_DAY,
    nextDue: BASE_DAY + 7 * DAY,
    consecutivePasses: 2,
    history: [],
  };
  const now = BASE_DAY + 7 * DAY + 12 * 3600_000;
  const res = stepMemoryTrack(rec, 'fail', now);
  assert.equal(res.resetToDay1, true);
  assert.equal(res.record.round, 0);
  assert.equal(res.record.consecutivePasses, 0);
  assert.equal(res.record.nextDue, startOfDay(now) + 1 * DAY);
  assert.equal(res.record.mastered, false);
});

await t('跨天严格边界：23:59:59 到期 vs 提前一天 23:59:59 未到期', async () => {
  const rec = {
    reviewTrack: TRACK_RETRIEVAL,
    round: 1,
    totalRounds: 3,
    startAt: BASE_DAY,
    nextDue: BASE_DAY + 7 * DAY,
    inReview: true,
    reviewStatus: 'active',
    isReserve: false,
  };
  // Day 6 的 23:59:59.999 → 尚未到期
  assert.equal(isDualTrackDue(rec, BASE_DAY + 7 * DAY - 1), false);
  // Day 7 的 00:00:00.000 → 刚好到期
  assert.equal(isDualTrackDue(rec, BASE_DAY + 7 * DAY), true);
  // Day 7 的 23:59:59.999 → 仍到期
  assert.equal(isDualTrackDue(rec, BASE_DAY + 8 * DAY - 1), true);
  // 储备题恒不到期
  assert.equal(isDualTrackDue({ ...rec, isReserve: true }, BASE_DAY + 10 * DAY), false);
});

console.log('\n[2] 检索轨（1/7/30）、连续 2 次独立全对动态清出与考前冲刺压缩');

await t('检索轨常规流转：Day 1(盲测非独立) → Day 7(独立第1次) → Day 30(独立第2次) 自动清出', async () => {
  const init = {
    problemId: 'ret-1',
    reviewTrack: TRACK_RETRIEVAL,
    round: 0,
    totalRounds: 3,
    startAt: BASE_DAY,
    nextDue: BASE_DAY + 1 * DAY,
    consecutivePasses: 0,
    history: [],
  };

  // Day 1: 60s 盲测通过（independent=false），推进到 Day 7，连胜保持 0
  const d1 = stepRetrievalTrack(init, 'pass', { independent: false, now: BASE_DAY + 1 * DAY + 1000 });
  assert.equal(d1.record.round, 1);
  assert.equal(d1.record.nextDue, BASE_DAY + 7 * DAY);
  assert.equal(d1.record.consecutivePasses, 0);
  assert.equal(d1.autoCleared, false);

  // Day 7: 独立整题全对（independent=true），consecutivePasses=1，推进到 Day 30
  const d7 = stepRetrievalTrack(d1.record, 'pass', { independent: true, now: BASE_DAY + 7 * DAY + 1000 });
  assert.equal(d7.record.round, 2);
  assert.equal(d7.record.nextDue, BASE_DAY + 30 * DAY);
  assert.equal(d7.record.consecutivePasses, 1);
  assert.equal(d7.autoCleared, false);

  // Day 30: 跨单元独立全对（independent=true），consecutivePasses=2 → 自动清出
  const d30 = stepRetrievalTrack(d7.record, 'pass', { independent: true, now: BASE_DAY + 30 * DAY + 1000 });
  assert.equal(d30.autoCleared, true);
  assert.equal(d30.nextCardStatus, 'mastered');
  assert.equal(d30.record.nextDue, null);
  assert.equal(d30.record.reviewStatus, 'graduated');
  assert.equal(d30.record.consecutivePasses, 2);
  assertNoDeprecatedAliases(d30.record);
});

await t('连续 2 次独立全对直接清出池（即使刚到第 2 轮）；非独立通过中断连胜不误清出', async () => {
  const init = {
    problemId: 'ret-2x',
    reviewTrack: TRACK_RETRIEVAL,
    round: 0,
    totalRounds: 3,
    startAt: BASE_DAY,
    nextDue: BASE_DAY + 1 * DAY,
    consecutivePasses: 0,
    history: [],
  };

  // 第 1 次独立全对 → consecutivePasses=1，尚未清出
  const p1 = stepRetrievalTrack(init, 'pass', { independent: true, now: BASE_DAY + 1 * DAY });
  assert.equal(p1.autoCleared, false);
  assert.equal(p1.record.consecutivePasses, 1);

  // 若中间有一次非独立（看线索）通过 → 连胜归零，不会提前清出
  const nonIndep = stepRetrievalTrack(p1.record, 'pass', { independent: false, now: BASE_DAY + 7 * DAY });
  assert.equal(nonIndep.record.consecutivePasses, 0);
  assert.equal(nonIndep.autoCleared, false);

  // 若从 p1 直接迎来第 2 次独立全对 → 立即触发 consecutive_2_independent_pass 清出！
  const p2 = stepRetrievalTrack(p1.record, 'pass', { independent: true, now: BASE_DAY + 7 * DAY });
  assert.equal(p2.autoCleared, true);
  assert.equal(p2.clearedReason, 'consecutive_2_independent_pass');
  assert.equal(p2.nextCardStatus, 'mastered');
  assert.equal(p2.record.nextDue, null);
  assert.equal(p2.record.round, 3);
});

await t('考前冲刺压缩开关：将 Day 30 临时压缩为 Day 15，且实时影响到期判定', async () => {
  const day7Done = {
    problemId: 'ret-sprint',
    reviewTrack: TRACK_RETRIEVAL,
    round: 2,
    totalRounds: 3,
    startAt: BASE_DAY,
    nextDue: BASE_DAY + 30 * DAY,
    inReview: true,
    reviewStatus: 'active',
    isReserve: false,
  };
  // 第 15 天：常规模式未到期，开启考前冲刺后立即到期！
  assert.equal(isDualTrackDue(day7Done, BASE_DAY + 15 * DAY, { examSprint: false }), false);
  assert.equal(isDualTrackDue(day7Done, BASE_DAY + 15 * DAY, { examSprint: true }), true);
  assert.equal(getEffectiveNextDue(day7Done, { examSprint: true }), BASE_DAY + 15 * DAY);

  // 开启冲刺后从 Day 7 推进也直接排到 Day 15
  const d7Sprint = stepRetrievalTrack(
    { ...day7Done, round: 1, nextDue: BASE_DAY + 7 * DAY },
    'pass',
    { independent: true, examSprint: true, now: BASE_DAY + 7 * DAY }
  );
  assert.equal(d7Sprint.record.nextDue, BASE_DAY + 15 * DAY);
});

console.log('\n[3] 数据库联动：动态清出 + 撤销回退 + 踩坑附例退回 + A 病闪卡双轨流转');

await t('B 病错题连续 2 次独立全对自动清出至 mastered，撤销后精准还原为 active', async () => {
  const prob = await saveQuickMistakeCard({
    subject: 'physics',
    title: '传送带双轨清出测试题',
    stem: '水平传送带以恒定速度运动，小物块无初速放上。',
    leadModel: '传送带模型',
    wrongChain: '直接按全程匀加速算位移',
    rightChain: '先求共速位移再与传送带长度对比',
    triggerSignals: ['水平传送带'],
  });
  assert.equal(prob.mistakeCardExt.cardStatus, 'active');

  const firstPass = await passRetrievalReview(prob.id, { independent: true, now: BASE_DAY + 1 * DAY });
  assert.equal(firstPass.autoCleared, false);
  assert.equal((await db.get('problems', prob.id)).mistakeCardExt.cardStatus, 'active');

  const secondPass = await passRetrievalReview(prob.id, { independent: true, now: BASE_DAY + 7 * DAY });
  assert.equal(secondPass.autoCleared, true);
  assert.equal(secondPass.clearedReason, 'consecutive_2_independent_pass');
  assert.equal((await db.get('problems', prob.id)).mistakeCardExt.cardStatus, 'mastered');

  // 执行既有 5 秒/事后撤销：reviews 与 problems.mistakeCardExt.cardStatus 必须同步回滚！
  const undoRes = await undoLastCheckin('problem', prob.id, BASE_DAY + 7 * DAY + 2000);
  assert.equal(undoRes.ok, true);
  assert.equal((await db.get('reviews', prob.id)).round, 1);
  assert.equal((await db.get('reviews', prob.id)).consecutivePasses, 1);
  assert.equal((await db.get('problems', prob.id)).mistakeCardExt.cardStatus, 'active');
});

await t('踩坑附例挂接触发 resetProblemByPitfallExample：原主卡退回 Day 1 并重新激活', async () => {
  const prob = await saveQuickMistakeCard({
    subject: 'physics',
    title: '踩坑附例重置主卡测试',
    stem: '斜面滑块与弹簧耦合过程。',
    leadModel: '弹簧与振动',
    wrongChain: '漏写弹力突变',
    rightChain: '按原长与平衡位置分段',
  });
  await passRetrievalReview(prob.id, { independent: true, now: BASE_DAY + 1 * DAY });
  await passRetrievalReview(prob.id, { independent: true, now: BASE_DAY + 7 * DAY });
  assert.equal((await db.get('problems', prob.id)).mistakeCardExt.cardStatus, 'mastered');

  const resetAt = BASE_DAY + 10 * DAY + 3600_000;
  const res = await resetProblemByPitfallExample(prob.id, { now: resetAt });
  assert.equal(res.resetToDay1, true);
  assert.equal(res.record.round, 0);
  assert.equal(res.record.nextDue, startOfDay(resetAt) + 1 * DAY);
  assert.equal((await db.get('problems', prob.id)).mistakeCardExt.cardStatus, 'active');
});

await t('A 病概念闪卡 1/3/7/15 双轨流转 + 卡壳退回 + undoLastCheckin("card") 撤销', async () => {
  const card = await saveQuickConceptCard(
    { subject: 'physics', model: '磁场圆周与动态圆', question: '洛伦兹力做功吗？', answer: '永不做功，只改方向' },
    { now: BASE_DAY }
  );
  assert.equal(card.reviewTrack, TRACK_MEMORY);
  assert.equal(card.round, 0);

  const p1 = await passMemoryCard(card.id, { now: BASE_DAY + 1 * DAY });
  assert.equal(p1.record.round, 1);
  assert.equal(p1.record.nextDue, BASE_DAY + 3 * DAY);

  const f1 = await failMemoryCard(card.id, { now: BASE_DAY + 3 * DAY });
  assert.equal(f1.record.round, 0);
  assert.equal(f1.record.nextDue, BASE_DAY + 4 * DAY);

  // 撤销刚才的「卡壳」打卡 → 恢复回 round=1, nextDue=BASE_DAY+3*DAY
  const undo = await undoLastCheckin('card', card.id, BASE_DAY + 3 * DAY + 1000);
  assert.equal(undo.ok, true);
  const restored = await db.get('cards', card.id);
  assert.equal(restored.round, 1);
  assert.equal(restored.nextDue, BASE_DAY + 3 * DAY);
});

console.log('\n[4] 防积压抗断更队列 & C 病执行统计面板');

await t('防积压调度器：按暴露次数高 → 逾期最早排序，且严格受单日 8~10 题上限保护', async () => {
  const now = BASE_DAY + 20 * DAY;
  const items = Array.from({ length: 12 }, (_, i) => ({
    id: `p-${i}`,
    exposureKey: i === 11 ? '高频病灶' : '普通模型',
    review: {
      reviewTrack: TRACK_RETRIEVAL,
      round: 0,
      totalRounds: 3,
      startAt: BASE_DAY,
      // i=0 最早逾期，i=10 次之；i=11 虽然晚逾期但暴露次数最高，应排第 1
      nextDue: BASE_DAY + (i + 1) * DAY,
      inReview: true,
      reviewStatus: 'active',
      isReserve: false,
    },
  }));
  const exposureMap = new Map([
    ['高频病灶', { totalCount: 5 }],
    ['普通模型', { totalCount: 1 }],
  ]);

  const q = buildAntiBacklogQueue(items, { exposureMap, dailyCap: 8, now });
  assert.equal(q.totalDue, 12);
  assert.equal(q.todayBatch.length, 8, '单日推荐上限 8 题，防雪崩');
  assert.equal(q.deferredCount, 4);
  assert.equal(q.todayBatch[0].id, 'p-11', '暴露次数最高优先排第一');
  assert.equal(q.todayBatch[1].id, 'p-0', '同暴露次数按逾期最早排优先');
  assert.ok(q.maxOverdueDays >= 18);
});

await t('C 病执行错误率统计、10 分钟纯计算打卡与 SVG 趋势图生成', async () => {
  const now = BASE_DAY + 15 * DAY;
  recordPureCalcCheckin({ subject: 'physics', minutes: 10, draftClean: true }, now);
  recordPureCalcCheckin({ subject: 'physics', minutes: 10, draftClean: false }, now - DAY);

  const stats = computeCPathologyStats({
    problems: [
      { id: 'c1', subject: 'physics', createdAt: now, mistakeCardExt: { leadModel: '导轨棒与线框', pathology: 'C_execution' } },
      { id: 'b1', subject: 'physics', createdAt: now, mistakeCardExt: { leadModel: '导轨棒与线框', pathology: 'B_retrieval' } },
    ],
    actionLogs: [
      { id: 'a1', subject: 'physics', action: '矢量正方向符号', model: '矢量正方向符号', pathology: 'C_execution', count: 2, createdAt: now - 2 * DAY },
    ],
    now,
    days: 14,
  });

  assert.equal(stats.summary.totalCErrors, 3);
  assert.equal(stats.summary.totalCalcCheckins, 2);
  assert.equal(stats.summary.draftCleanRatePct, 50);
  assert.equal(stats.dailyTrend.length, 14);
  assert.ok(stats.bySection.some((s) => s.name === '矢量正方向符号' && s.errorRatePct === 100));
  assert.ok(stats.bySection.some((s) => s.name === '导轨棒与线框' && s.errorRatePct === 50));

  const svg = renderCPathologyTrendSvg(stats.dailyTrend);
  assert.ok(svg.includes('<svg') && svg.includes('<path'), '应输出可渲染的轻量 SVG 折线趋势图');
});

console.log(`\n通过 ${pass} 项断言\n`);
