/**
 * 精析页「重置作答与错因」按钮挂载回归测试
 * 运行：node tests/learn-reset-button.test.mjs
 *
 * 覆盖：
 * 1. learn.js 顶部操作栏挂载按钮，复用 answer-reset.js + openModal 二次确认；
 * 2. 点击确认后走 resetAnswerAndMistakes → 广播 progress:reset → 字段清空；
 * 3. 390px 窄屏样式存在。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const { db } = await import('../src/core/db.js');
const { bus } = await import('../src/core/bus.js');
const { resetAnswerAndMistakes, hasResettableContent } = await import('../src/core/answer-reset.js');
const { ANSWER_RESET_TS_KEY } = await import('../src/core/merge.js');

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

await db.init();

const learnSrc = fs.readFileSync('./src/views/learn.js', 'utf8');

console.log('\n[1] 精析页按钮挂载点');

t('复用 answer-reset.js 的 hasResettableContent 与 resetAnswerAndMistakes', () => {
  assert.ok(/import\s*\{[^}]*hasResettableContent[^}]*resetAnswerAndMistakes[^}]*\}\s*from\s*'[^']*answer-reset\.js'/.test(learnSrc) ||
    (/hasResettableContent/.test(learnSrc) && /resetAnswerAndMistakes/.test(learnSrc) && /answer-reset\.js/.test(learnSrc)),
    '必须复用同一套重置函数，不能另写一份');
});

t('挂载在顶部操作栏 .learn-head-tools 并带 testid / disabled 防误触', () => {
  assert.ok(/querySelector\(['"]\.learn-head-tools['"]\)/.test(learnSrc), '按钮应挂在三科共用的顶部栏');
  assert.ok(/['"]data-testid['"]\s*:\s*['"]learn-reset-answer-mistakes['"]/.test(learnSrc));
  assert.ok(/disabled:\s*!canReset/.test(learnSrc), '无可重置内容时应禁用');
  assert.ok(/hasResettableContent\(progress\)/.test(learnSrc));
});

t('二次确认复用 openModal，确认回调才调用重置', () => {
  assert.ok(/from ['"]\.\.\/components\/modal\.js['"]/.test(learnSrc));
  assert.ok(/openModal\(\{[\s\S]*?title:\s*['"]重置作答与错因？['"]/.test(learnSrc));
  assert.ok(/confirm|确认重置/.test(learnSrc));
});

t('订阅 progress:reset 后重挂引擎，确保选项与错因解锁', () => {
  assert.ok(/bus\.on\(['"]progress:reset['"]/.test(learnSrc));
  assert.ok(/mountEngine\(\)/.test(learnSrc));
});

t('390px 窄屏样式存在', () => {
  const css = fs.readFileSync('./assets/css/engine-calc.css', 'utf8');
  assert.ok(/\.learn-reset-btn/.test(css));
  assert.ok(/@media\s*\(max-width:\s*390px\)/.test(css));
});

console.log('\n[2] 点击确认后的真实链路');

await (async () => {
  const pid = 'learn-reset-btn-1';
  const NOW = 1_700_000_000_000;
  await db.put('problems', { id: pid, data: { meta: { id: pid, type: 'choice' } }, isReserve: false });
  await db.put('progress', {
    problemId: pid,
    selected: ['A'],
    revealed: true,
    mistakes: [{ qid: 'opt-A', errorType: '审题失误', label: '漏条件' }],
    updatedAt: NOW - 1000,
  });

  let event = null;
  const off = bus.on('progress:reset', (p) => { event = p; });
  assert.equal(hasResettableContent(await db.get('progress', pid)), true);
  const res = await resetAnswerAndMistakes(pid, NOW);
  off();

  assert.equal(res.ok, true);
  assert.ok(event && event.problemId === pid, '必须广播 progress:reset 让精析页重挂引擎');
  const cleared = await db.get('progress', pid);
  assert.deepEqual(cleared.selected, []);
  assert.equal(cleared.revealed, false);
  assert.deepEqual(cleared.mistakes, []);
  assert.ok(Number.isFinite(cleared[ANSWER_RESET_TS_KEY]));
  assert.equal(hasResettableContent(cleared), false, '重置后按钮应自动禁用');
  pass++;
  console.log('  ✓ 确认后广播 progress:reset，作答与错因清空，按钮自动禁用');
})().catch((e) => {
  console.error(`  ✗ 确认后链路\n    ${e.message}`);
  process.exitCode = 1;
});

console.log(`\n通过 ${pass} 项断言\n`);
