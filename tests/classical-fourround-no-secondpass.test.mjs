/**
 * 文言文 4 轮复习「单轮盲考」/ Day0 二刷保留 回归测试
 * 运行：node tests/classical-fourround-no-secondpass.test.mjs
 *
 * 覆盖：
 * 1. 4 轮阶段（day0Done=true、practiceOnly=false）答错不回队尾、无二刷标签、文案为排期提示；
 * 2. 当天快刷（day0Done=false）与自由抽背的二刷机制原样保留；
 * 3. r2Failed 跨天排期分流与理科 4 轮逻辑不受影响（已有断言一律不删不改）
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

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

const shared = fs.readFileSync('./src/views/read/shared.js', 'utf8');
const review = fs.readFileSync('./src/views/library/review.js', 'utf8');
const classical = fs.readFileSync('./src/core/classical.js', 'utf8');
const coreReview = fs.readFileSync('./src/core/review.js', 'utf8');

console.log('\n[1] 4 轮阶段：单轮盲考，无二刷');

t('存在 4 轮识别判定（day0Done 且非自由抽背）', () => {
  assert.ok(/const isFourRound = Boolean\(pt\.day0Done\) && !practiceOnly/.test(shared));
  assert.ok(/const isFourRoundDrill = !practiceOnly && items\.length > 0 && items\.every/.test(shared));
});

t('4 轮答错不插回队尾：queue.push 受 !isFourRound 保护且仅一处', () => {
  assert.ok(/if \(!isFourRound\) queue\.push\(updated\)/.test(shared));
  const pushCount = (shared.match(/queue\.push\(updated\)/g) || []).length;
  assert.equal(pushCount, 1, '回插队尾只允许一处，且必须被 4 轮排除');
});

t('4 轮不显示「当天二刷」标签', () => {
  assert.ok(/const isSecondPass = requeuedSet\.has\(pt\.id\) && !isFourRound/.test(shared));
});

t('4 轮答错按钮/完成语为排期提示，且 4 轮 toast 分支不含「二刷」', () => {
  assert.ok(/答错了 · 已记录，下次排期见/.test(shared));
  assert.ok(/isFourRoundDrill[\s\S]{0,80}单轮盲考已完成/.test(shared));
  const branch = shared.match(/if \(isFourRound\) \{[\s\S]*?\n                  \} else/);
  assert.ok(branch, '4 轮独立 toast 分支必须存在');
  assert.ok(!/二刷/.test(branch[0]), '4 轮分支的 toast 不得出现「二刷」');
});

console.log('\n[2] Day0 与自由抽背：二刷机制原样保留');

t('Day0 答错仍加入当天二刷队列并回队尾', () => {
  assert.ok(/requeuedSet\.add\(pt\.id\);[\s\S]{0,200}已加入当天二刷队列/.test(shared));
  assert.ok(/答错了 · 加入当天二刷/.test(shared));
});

t('「当天二刷」标签与 testid 保留', () => {
  assert.ok(/['"]data-testid['"]\s*:\s*['"]cl-second-pass-tag['"]/.test(shared));
  assert.ok(/'当天二刷'/.test(shared));
});

t('自由抽背「本轮二刷」保留', () => {
  assert.ok(/答错了 · 加入本轮二刷/.test(shared));
  assert.ok(/已加入本轮二刷队列/.test(shared));
});

console.log('\n[3] r2Failed 排期分流与理科逻辑不受影响');

t('文言文与理科卡片的「第3天曾错 · 走 7→15 天」排期标签保留', () => {
  assert.ok(/第3天曾错 · 走 7→15 天/.test(shared));
  assert.ok(/第3天曾错 · 走 7→15 天/.test(review));
});

t('classical.js 的 failPoint 仍写 r2Failed，passPoint 仍按 r2Failed 分流', () => {
  assert.ok(/r2Failed: isDay3 \? true : Boolean\(pt\.r2Failed\)/.test(classical));
  assert.ok(/prevRound === 1 && !pt\.r2Failed/.test(classical));
});

t('理科 4 轮引擎的 r2Failed 逻辑未改动', () => {
  assert.ok(/prevRound === 1 && !rev\.r2Failed/.test(coreReview));
  assert.ok(/r2Failed: prevRound === 1 \? true : Boolean\(rev\.r2Failed\)/.test(coreReview));
});

t('4 轮盲考入口仍只取 day0Done 条目且 practiceOnly=false', () => {
  assert.ok(/\.filter\(\(pt\) => pt\.day0Done\)/.test(review));
  assert.ok(/practiceOnly:\s*false/.test(review));
});

console.log(`\n通过 ${pass} 项断言\n`);
