/**
 * 「全部复习计划」卡片直接撤销测试（含无快照历史记录兜底）
 * 运行：node tests/review-card-rollback.test.mjs
 *
 * 覆盖：
 * 1. 文言文 0/4 无快照卡片「撤回当天刷」：退出 4 轮、退回当天待刷、重算 todayDrilled；
 * 2. 1/4 无快照卡片「撤销打卡」：步退到 0/4、移除最后一条 history、回到今日待复习；
 * 3. 有快照记录仍优先走既有快照回滚；
 * 4. 回退后与云端旧记录 merge 不回弹；
 * 5. 卡片按钮文案与 390px 窄屏样式。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const { db } = await import('../src/core/db.js');
const { isDue, startOfDay, DAY } = await import('../src/core/review.js');
const { isPointDue } = await import('../src/core/classical.js');
const {
  rollbackReviewCard,
  buildEnrollmentRollbackRecord,
  buildStepBackRecord,
} = await import('../src/core/review-undo.js');
const { buildSnapshot, SNAPSHOT_KEY } = await import('../src/core/review-snapshot.js');
const { mergeStore, REVIEW_TS_KEY } = await import('../src/core/merge.js');

let pass = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}

await db.init();

const NOW = 1_700_000_000_000;
const TODAY = startOfDay(NOW);

console.log('\n[1] 文言文 0/4 无快照：撤回当天刷');

await t('无快照 0/4 文言文考点撤出 4 轮计划并退回当天快刷', async () => {
  const ptId = 'cl-rollback-0';
  await db.put('passages', { id: 'ps-rollback', todayDrilled: true, todayDrilledAt: NOW - DAY });
  await db.put('classicalPoints', {
    id: ptId,
    passageId: 'ps-rollback',
    term: '权知',
    sentence: '权知开封府',
    day0Done: true,
    round: 0,
    totalRounds: 4,
    startAt: TODAY,
    nextDue: TODAY + DAY,
    inReview: true,
    reviewStatus: 'active',
    history: [{ stage: 'day0', at: NOW - DAY, result: 'pass' }],
    updatedAt: NOW - DAY,
  });

  const res = await rollbackReviewCard('classical', ptId, NOW);
  assert.equal(res.ok, true);
  assert.equal(res.mode, 'fallback');
  const pt = await db.get('classicalPoints', ptId);
  assert.equal(pt.day0Done, false, '退回当天快刷未毕业态');
  assert.equal(pt.inReview, false);
  assert.equal(pt.reviewStatus, 'not_enrolled');
  assert.equal('startAt' in pt, false, '4 轮排期起点须清空');
  assert.equal('nextDue' in pt, false, '4 轮排期须清空');
  assert.equal(pt.clearedFields.nextDue, NOW, '清空字段须打标记防回弹');
  assert.equal(pt[REVIEW_TS_KEY], NOW, '须盖复习领域时间戳');
  assert.equal(isPointDue(pt, NOW), true, '立即可回到当天快刷待刷列表');

  const passage = await db.get('passages', 'ps-rollback');
  assert.equal(passage.todayDrilled, false, '所属篇目当天已刷标记须重算');
  assert.equal(passage.todayDrilledAt, null);
});

await t('纯函数不修改入参，且不误给题目记录加 day0Done', () => {
  const before = { problemId: 'p', round: 0, inReview: true, reviewStatus: 'active', nextDue: TODAY + DAY };
  const next = buildEnrollmentRollbackRecord(before, NOW);
  assert.equal(before.nextDue, TODAY + DAY);
  assert.equal(before.inReview, true);
  assert.equal('day0Done' in next, false, '题目不是文言文考点');
  assert.equal(next.inReview, false);
  assert.equal(next.reviewStatus, 'not_enrolled');
});

console.log('\n[2] 1/4 无快照：撤销打卡步退一轮');

await t('1/4 卡片步退到 0/4 并回到今日待复习', async () => {
  const pid = 'rv-rollback-1';
  await db.put('reviews', {
    problemId: pid,
    round: 1,
    totalRounds: 4,
    nextDue: TODAY + 3 * DAY,
    startAt: TODAY - DAY,
    r2Failed: true,
    skippedRounds: [2],
    inReview: true,
    reviewStatus: 'active',
    history: [
      { round: 1, at: NOW - 3 * DAY, result: 'pass' },
      { round: 2, at: NOW - DAY, result: 'pass_jump4' },
    ],
    updatedAt: NOW - DAY,
  });

  const res = await rollbackReviewCard('problem', pid, NOW);
  assert.equal(res.ok, true);
  const rev = await db.get('reviews', pid);
  assert.equal(rev.round, 0, '1/4 → 0/4');
  assert.equal(rev.history.length, 1, '移除该轮最后一条打卡记录');
  assert.deepEqual(rev.history[0], { round: 1, at: NOW - 3 * DAY, result: 'pass' });
  assert.equal('r2Failed' in rev, false, '清理本轮产生的排期分流标记');
  assert.equal('skippedRounds' in rev, false);
  assert.equal(rev.nextDue, TODAY, 'nextDue 设为今天');
  assert.equal(rev.clearedFields.r2Failed, NOW);
  assert.equal(rev[REVIEW_TS_KEY], NOW);
  assert.equal(isDue(rev, NOW), true, '立即进入今日待复习队列');
  assert.equal(rev.inReview, true);
});

await t('纯函数：0 轮不会步退，负数轮次同样拒绝', () => {
  assert.equal(buildStepBackRecord({ round: 0 }, NOW), null);
  assert.equal(buildStepBackRecord({ round: -1 }, NOW), null);
});

console.log('\n[3] 有快照优先沿用既有回滚');

await t('存在快照时走快照路径，不被兜底逻辑覆盖', async () => {
  const pid = 'rv-rollback-snap';
  const before = {
    problemId: pid,
    round: 2,
    totalRounds: 4,
    nextDue: TODAY + 3 * DAY,
    history: [{ round: 2, at: NOW - DAY, result: 'pass' }],
    updatedAt: NOW - 2 * DAY,
  };
  const snap = buildSnapshot(before, 'round-pass', NOW - DAY);
  await db.put('reviews', {
    ...before,
    round: 3,
    nextDue: TODAY + 7 * DAY,
    history: [...before.history, { round: 3, at: NOW, result: 'pass' }],
    [SNAPSHOT_KEY]: snap,
  });
  const res = await rollbackReviewCard('problem', pid, NOW + 1000);
  assert.equal(res.mode, 'snapshot');
  const rev = await db.get('reviews', pid);
  assert.equal(rev.round, 2, '快照精确恢复到打卡前轮次，而非简单 -1');
  assert.equal(rev.nextDue, TODAY + 3 * DAY);
  assert.equal(rev[SNAPSHOT_KEY], undefined);
});

console.log('\n[4] 合并防回弹');

await t('文言文回退后的记录与云端旧进度合并不回弹', async () => {
  const ptId = 'cl-rollback-merge';
  await db.put('classicalPoints', {
    id: ptId, passageId: 'ps-merge', day0Done: false, round: 0,
    inReview: false, reviewStatus: 'not_enrolled',
    startAt: undefined, nextDue: undefined,
    updatedAt: NOW, [REVIEW_TS_KEY]: NOW,
  });
  const local = await db.get('classicalPoints', ptId);
  const cloud = {
    id: ptId, passageId: 'ps-merge', day0Done: true, round: 2,
    nextDue: TODAY + 7 * DAY, startAt: TODAY,
    inReview: true, reviewStatus: 'active',
    updatedAt: NOW - 5 * DAY,
  };
  const { records } = mergeStore('classicalPoints', [local], [cloud], new Map());
  assert.equal(records[0].day0Done, false);
  assert.equal(records[0].round, 0);
  assert.equal(records[0].reviewStatus, 'not_enrolled');
  assert.equal('nextDue' in records[0], false);
});

await t('1/4 步退后的记录与云端旧进度合并不回弹', async () => {
  const pid = 'rv-rollback-merge';
  await db.put('reviews', {
    problemId: pid, round: 0, totalRounds: 4, nextDue: TODAY,
    inReview: true, reviewStatus: 'active',
    history: [], updatedAt: NOW, [REVIEW_TS_KEY]: NOW,
  });
  const local = await db.get('reviews', pid);
  const cloud = {
    problemId: pid, round: 1, totalRounds: 4, nextDue: TODAY + 3 * DAY,
    r2Failed: true, skippedRounds: [2],
    history: [{ round: 2, at: NOW - DAY, result: 'pass' }],
    inReview: true, reviewStatus: 'active', updatedAt: NOW - 4 * DAY,
  };
  const { records } = mergeStore('reviews', [local], [cloud], new Map());
  assert.equal(records[0].round, 0);
  assert.equal(records[0].nextDue, TODAY);
  assert.equal('r2Failed' in records[0], false);
  assert.equal('skippedRounds' in records[0], false);
  assert.equal(records[0].history.length, 0);
});

console.log('\n[5] 卡片按钮与窄屏样式');

t('每张卡片常驻撤销按钮，按轮次切换文案', () => {
  const src = fs.readFileSync('./src/views/library/review.js', 'utf8');
  assert.ok(/const label = isEnrollment \? '撤回当天刷' : '撤销打卡'/.test(src));
  assert.ok(/rollbackBtn\('classical', pt\.id, round\)/.test(src));
  assert.ok(/rollbackBtn\('problem', rec\.id, round\)/.test(src));
  assert.ok(/openModal\(\{/.test(src), '撤销前须二次确认');
  assert.ok(/r\.inReview !== false && r\.reviewStatus !== 'not_enrolled'/.test(src), '撤回条目须从计划中撤出');
});

t('390px 下两个按钮紧凑并排不换行', () => {
  const css = fs.readFileSync('./assets/css/library.css', 'utf8');
  assert.ok(/\.rv-actions\s*\{[^}]*flex-wrap:\s*nowrap/.test(css));
  assert.ok(/\.rv-actions\s+\.btn\s*\{[^}]*white-space:\s*nowrap/.test(css));
  const m = css.match(/@media\s*\(max-width:\s*390px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(m && /\.rv-actions/.test(m[1]), '390px 媒体查询内应有 rv-actions 适配');
});

console.log(`\n通过 ${pass} 项断言\n`);
