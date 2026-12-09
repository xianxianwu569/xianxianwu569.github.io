/**
 * 引导式分页选择题（审题训练）全量重置测试
 * 运行：node tests/audit-guided-reset.test.mjs
 *
 * 覆盖：
 * 1. 所有引导环节持久化字段纳入重置白名单与 answerResetAt 领域防回弹保护；
 * 2. 重置后各小题 ✓ 完成标记 / 分模型进度 / 错因反馈 / 简图解锁来源全部归零；
 * 3. 合并云端旧进度时旧答案与 ✓ 不回弹；
 * 4. 「重做训练」按钮链路复用二次确认，390px 窄屏适配。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const { db } = await import('../src/core/db.js');
const {
  RESETTABLE_FIELDS,
  hasResettableContent,
  buildResetProgress,
  resetAnswerAndMistakes,
} = await import('../src/core/answer-reset.js');
const { ANSWER_STATE_FIELDS, ANSWER_RESET_TS_KEY, mergeStore } = await import('../src/core/merge.js');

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
async function ta(name, fn) {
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

const PID = 'guided-reset-1';
const NOW = 1_700_000_000_000;

console.log('\n[1] 引导进度字段全量纳入重置与防回弹范围');

t('引导环节字段全部在 answer-reset 白名单里', () => {
  for (const f of ['solvedAudit', 'solvedModules', 'mistakes', 'selected', 'revealed', 'decision', 'decisionLog']) {
    assert.ok(RESETTABLE_FIELDS.includes(f), `${f} 必须可重置`);
  }
});

t('引导环节字段全部受 answerResetAt 领域时间戳保护', () => {
  for (const f of ['solvedAudit', 'solvedModules', 'mistakes', 'selected', 'revealed']) {
    assert.ok(ANSWER_STATE_FIELDS.includes(f), `${f} 必须在 ANSWER_STATE_FIELDS 中`);
  }
});

console.log('\n[2] 重置后全部引导进度归零');

t('纯函数：完成态 / 分模型 / 错因 / 简图解锁来源全部清空并盖章', () => {
  const prev = {
    problemId: PID,
    solvedAudit: ['q-sketch-1', 'q-sketch-2', 'q-object-1'],
    solvedModules: ['mod-1', 'mod-2'],
    mistakes: [{ qid: 'q-sketch-1', errorType: '审题失误', label: '误选 B' }],
    selected: ['B'],
    revealed: true,
    zoomLevel: 2,
  };
  const { next, cleared } = buildResetProgress(prev, NOW);
  assert.deepEqual(next.solvedAudit, [], '✓ 完成标记与小题完成态归零');
  assert.deepEqual(next.solvedModules, [], '分模型进度归零');
  assert.deepEqual(next.mistakes, [], '错因反馈归零');
  assert.deepEqual(next.selected, []);
  assert.equal(next.revealed, false);
  assert.equal(next.zoomLevel, 2, '视图偏好保留');
  assert.equal(next[ANSWER_RESET_TS_KEY], NOW);
  assert.ok(cleared.includes('solvedAudit') && cleared.includes('solvedModules'));
  assert.equal(hasResettableContent(next), false, '重置后按钮应自动禁用');
});

console.log('\n[3] 集成：重置后合并云端旧进度不回弹');

await ta('云端旧的 ✓ 标记 / 简图层 / 错因不会复活', async () => {
  await db.put('progress', {
    problemId: PID,
    solvedAudit: ['q-sketch-1', 'q-object-1'],
    solvedModules: ['mod-1'],
    mistakes: [{ qid: 'q-sketch-1', errorType: '审题失误', label: '旧错因' }],
    selected: ['B'],
    revealed: true,
    updatedAt: NOW - 1000,
  });
  const res = await resetAnswerAndMistakes(PID, NOW);
  assert.equal(res.ok, true);
  const local = await db.get('progress', PID);
  const cloud = {
    problemId: PID,
    solvedAudit: ['q-sketch-1', 'q-sketch-2', 'q-object-1'],
    solvedModules: ['mod-1', 'mod-2'],
    mistakes: [{ qid: 'q-sketch-1', errorType: '审题失误', label: '云端旧错因' }],
    selected: ['B'],
    revealed: true,
    updatedAt: NOW - 50000,
  };
  const { records } = mergeStore('progress', [local], [cloud], new Map());
  assert.deepEqual(records[0].solvedAudit, []);
  assert.deepEqual(records[0].solvedModules, []);
  assert.deepEqual(records[0].mistakes, []);
  assert.deepEqual(records[0].selected, []);
  assert.equal(records[0].revealed, false);
});

console.log('\n[4] 按钮链路与窄屏样式');

t('精析页统一二次确认入口并传给引擎', () => {
  const src = fs.readFileSync('./src/views/learn.js', 'utf8');
  assert.ok(/const requestResetWithConfirm\s*=/.test(src));
  assert.ok(/onRequestReset:\s*requestResetWithConfirm/.test(src));
  assert.ok(/引导式分页选择题/.test(src), '确认文案须明确覆盖引导环节');
  assert.ok(/重置作答与错因/.test(src));
});

t('审题训练卡片有「重做训练」按钮并调用 onRequestReset', () => {
  const src = fs.readFileSync('./src/engines/calc/audit.js', 'utf8');
  assert.ok(/['"]data-testid['"]\s*:\s*['"]audit-redo-training['"]/.test(src));
  assert.ok(/重做训练/.test(src));
  assert.ok(/onRequestReset\(\)/.test(src));
  assert.ok(/function resetAllLocal\(\)/.test(src));
});

t('calc 引擎「从头审题」补盖 answerResetAt 防回弹', () => {
  const src = fs.readFileSync('./src/engines/calc/index.js', 'utf8');
  assert.ok(/stampAnswerReset\(saved, now\)/.test(src));
  assert.ok(/onRequestReset,/.test(src));
});

t('390px 窄屏适配「重做训练」按钮', () => {
  const css = fs.readFileSync('./assets/css/engine-calc.css', 'utf8');
  assert.ok(/\.audit-redo-btn/.test(css));
  const m = css.match(/@media\s*\(max-width:\s*390px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(m && /\.audit-redo-btn/.test(m[1]), '390px 媒体查询内应有 audit-redo-btn 适配');
});

console.log(`\n通过 ${pass} 项断言\n`);
