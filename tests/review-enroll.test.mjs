/**
 * 统一四轮复习入队器 —— 单元测试
 * 验证：三类入口字段一致、isReserve 标记正确、既有 4 轮排期不回归、别名字段已彻底移除。
 * 运行：node tests/review-enroll.test.mjs
 */
import assert from 'node:assert/strict';
import {
  enrollToFourRoundReview,
  applyReviewStatus,
  isReserveRecord,
  foregroundOnly,
  excludeReserveDerived,
  FOUR_ROUND_DAYS,
  MAX_ROUNDS,
  DEPRECATED_ALIAS_FIELDS,
} from '../src/core/review-enroll.js';
import { OFFSETS_DAYS, TOTAL_ROUNDS, scheduleOf, isDue, isFinished, DAY } from '../src/core/review.js';
import { CLASSICAL_OFFSETS, CLASSICAL_TOTAL_ROUNDS } from '../src/core/classical.js';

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

console.log('\n[1] 常量与项目原设定一致');
t('FOUR_ROUND_DAYS = [1,3,7,15]，与 review.js OFFSETS_DAYS 一致', () => {
  assert.deepEqual(FOUR_ROUND_DAYS, [1, 3, 7, 15]);
  assert.deepEqual(FOUR_ROUND_DAYS, OFFSETS_DAYS);
});
t('与 classical.js CLASSICAL_OFFSETS 一致（文理共用同一节奏）', () => {
  assert.deepEqual(FOUR_ROUND_DAYS, CLASSICAL_OFFSETS);
});
t('MAX_ROUNDS = 4，与两处 TOTAL_ROUNDS 一致', () => {
  assert.equal(MAX_ROUNDS, 4);
  assert.equal(MAX_ROUNDS, TOTAL_ROUNDS);
  assert.equal(MAX_ROUNDS, CLASSICAL_TOTAL_ROUNDS);
});

console.log('\n[2] 统一入队标记写齐');
t('isReserve 恒为 false（前台正式错题/考点）', () => {
  const r = enrollToFourRoundReview({ id: 'x' }, NOW);
  assert.equal(r.isReserve, false);
});
t('即使入参带 isReserve:true 也被强制改为 false', () => {
  const r = enrollToFourRoundReview({ id: 'x', isReserve: true }, NOW);
  assert.equal(r.isReserve, false, '入队即代表前台正式题，不得残留储备标记');
});
t('inReview / reviewStatus 写齐', () => {
  const r = enrollToFourRoundReview({ id: 'x' }, NOW);
  assert.equal(r.inReview, true);
  assert.equal(r.reviewStatus, 'active');
});
t('createdAt 保留传入值，缺省用 now', () => {
  assert.equal(enrollToFourRoundReview({ id: 'x', createdAt: 123 }, NOW).createdAt, 123);
  assert.equal(enrollToFourRoundReview({ id: 'x' }, NOW).createdAt, NOW);
});
t('updatedAt 恒为 now', () => {
  assert.equal(enrollToFourRoundReview({ id: 'x', updatedAt: 1 }, NOW).updatedAt, NOW);
});
t('不修改入参对象（纯函数）', () => {
  const src = { id: 'x' };
  enrollToFourRoundReview(src, NOW);
  assert.equal(src.isReserve, undefined, '入参不得被污染');
});

console.log('\n[3] 原生字段为唯一口径 —— 既有排期不回归');
t('round/totalRounds/nextDue/startAt 写入', () => {
  const r = enrollToFourRoundReview({ id: 'x' }, NOW);
  assert.equal(r.round, 0);
  assert.equal(r.totalRounds, 4);
  assert.equal(r.nextDue, NOW + DAY);
  assert.equal(r.startAt, NOW);
});
t('round 缺省为 0（待第 1 轮）', () => {
  assert.equal(enrollToFourRoundReview({ id: 'x' }, NOW).round, 0);
});
t('nextDue 缺省 = now + 第 1 轮间隔', () => {
  assert.equal(enrollToFourRoundReview({ id: 'x' }, NOW).nextDue, NOW + 1 * DAY);
});
t('传入原生 nextDue 时必须保留（文言文 day0 用 startOfDay）', () => {
  const day0 = 1_699_996_800_000; // 某天 0 点
  const r = enrollToFourRoundReview({ id: 'x', nextDue: day0 }, NOW);
  assert.equal(r.nextDue, day0);
});
t('显式 nextDue: null（已毕业）必须保留', () => {
  const r = enrollToFourRoundReview({ id: 'x', round: 4, totalRounds: 4, nextDue: null }, NOW);
  assert.equal(r.nextDue, null);
  assert.equal(r.inReview, false);
  assert.equal(r.reviewStatus, 'graduated');
});
t('入队记录可被既有 isDue 正确判定（不破调度）', () => {
  const r = enrollToFourRoundReview({ problemId: 'p', nextDue: NOW - DAY }, NOW);
  assert.equal(isDue(r, NOW), true, '到期判定必须仍生效');
});
t('入队记录 scheduleOf 产出 4 个排期点', () => {
  const r = enrollToFourRoundReview({ problemId: 'p' }, NOW);
  const sched = scheduleOf(r);
  assert.equal(sched.length, 4);
  assert.equal(isFinished(r), false);
});

console.log('\n[4] 别名字段已彻底移除（消除双写冗余）');
t('入队结果不含 nextReviewAt / reviewRound / maxRounds', () => {
  const r = enrollToFourRoundReview({ id: 'x' }, NOW);
  for (const k of DEPRECATED_ALIAS_FIELDS) {
    assert.equal(k in r, false, `入队结果不得再写入别名字段 ${k}`);
  }
});
t('入参残留的别名会被清洗掉', () => {
  const r = enrollToFourRoundReview(
    { id: 'x', nextReviewAt: 1, reviewRound: 2, maxRounds: 9, round: 2, totalRounds: 4, nextDue: 5 },
    NOW
  );
  assert.equal('nextReviewAt' in r, false);
  assert.equal('reviewRound' in r, false);
  assert.equal('maxRounds' in r, false);
  assert.equal(r.round, 2, '原生字段不受影响');
  assert.equal(r.totalRounds, 4);
  assert.equal(r.nextDue, 5);
});
t('applyReviewStatus 同样不写别名字段', () => {
  const rec = applyReviewStatus({ round: 2, totalRounds: 4, nextDue: 12345, maxRounds: 9 }, NOW);
  for (const k of DEPRECATED_ALIAS_FIELDS) {
    assert.equal(k in rec, false, `状态刷新不得写入别名字段 ${k}`);
  }
});

console.log('\n[5] 三类入口字段一致性');
t('文言文考点 / 数理错题 / 分阶训练错题 → 字段集合一致', () => {
  const classical = enrollToFourRoundReview({ id: 'cl-1', term: '走', day0Done: false }, NOW);
  const mathPhys = enrollToFourRoundReview({ problemId: 'p-1', todayChecked: false }, NOW);
  const tierWrong = enrollToFourRoundReview({ problemId: 'p-2', todayChecked: false }, NOW);

  const keys = ['isReserve', 'inReview', 'reviewStatus', 'round', 'totalRounds', 'nextDue'];
  for (const k of keys) {
    assert.equal(classical[k], mathPhys[k], `文言文 vs 数理 字段 ${k} 不一致`);
    assert.equal(mathPhys[k], tierWrong[k], `数理 vs 分阶 字段 ${k} 不一致`);
  }
  assert.equal(classical.isReserve, false);
  assert.equal(mathPhys.isReserve, false);
  assert.equal(tierWrong.isReserve, false);
});
t('业务字段不被覆盖', () => {
  const r = enrollToFourRoundReview({ id: 'cl-1', term: '走', meaning: '跑' }, NOW);
  assert.equal(r.term, '走');
  assert.equal(r.meaning, '跑');
});

console.log('\n[6] 轮次推进后复习状态刷新');
t('applyReviewStatus 后 inReview / reviewStatus 跟随 round', () => {
  const rec = applyReviewStatus({ round: 2, totalRounds: 4, nextDue: 12345 }, NOW);
  assert.equal(rec.inReview, true);
  assert.equal(rec.reviewStatus, 'active');
  assert.equal(rec.updatedAt, NOW);
});
t('毕业（round>=total）→ inReview=false, reviewStatus=graduated', () => {
  const rec = applyReviewStatus({ round: 4, totalRounds: 4, nextDue: null }, NOW);
  assert.equal(rec.inReview, false);
  assert.equal(rec.reviewStatus, 'graduated');
  assert.equal(rec.nextDue, null);
});
t('状态刷新不会改动 isReserve 既有标记', () => {
  const rec = applyReviewStatus({ round: 1, totalRounds: 4, nextDue: 1, isReserve: false }, NOW);
  assert.equal(rec.isReserve, false);
});

console.log('\n[7] 储备题判定与过滤（避免误伤）');
t('仅 isReserve === true 才算储备题', () => {
  assert.equal(isReserveRecord({ isReserve: true }), true);
  assert.equal(isReserveRecord({ isReserve: false }), false);
});
t('未标记的历史数据一律视为前台题（绝不被误伤）', () => {
  assert.equal(isReserveRecord({ id: 'legacy' }), false);
  assert.equal(isReserveRecord({ id: 'legacy', isReserve: undefined }), false);
  assert.equal(isReserveRecord({ id: 'legacy', isReserve: null }), false);
  assert.equal(isReserveRecord(null), false);
});
t('foregroundOnly 剔除储备题、保留未标记历史题', () => {
  const out = foregroundOnly([{ id: 'a' }, { id: 'b', isReserve: true }, { id: 'c', isReserve: false }]);
  assert.deepEqual(out.map((r) => r.id), ['a', 'c']);
});
t('excludeReserveDerived 剔除储备题衍生记录（含未打标的历史衍生记录）', () => {
  const problems = [{ id: 'fg' }, { id: 'rs', isReserve: true }];
  const cards = [
    { id: 'c1', problemId: 'fg' },
    { id: 'c2', problemId: 'rs' }, // 自身未打标，但归属储备题 → 必须剔除
    { id: 'c3', problemId: 'fg', isReserve: true }, // 自身打标 → 剔除
    { id: 'c4' }, // 无归属字段（如文言文考点）→ 保留
  ];
  assert.deepEqual(excludeReserveDerived(cards, problems).map((c) => c.id), ['c1', 'c4']);
});
t('excludeReserveDerived 传 null 时只按自身标记过滤', () => {
  const out = excludeReserveDerived([{ id: 'a' }, { id: 'b', isReserve: true }], null);
  assert.deepEqual(out.map((r) => r.id), ['a']);
});

console.log(`\n通过 ${pass} 项断言\n`);
