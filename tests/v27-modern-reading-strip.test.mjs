/**
 * 现代文尾部配套习题彻底截断（stripModernReadingQuestions）—— 单元测试
 *
 * 覆盖：
 * [1] 正文末尾紧跟 `6. 下列对小说相关内容的理解与分析，不恰当的一项是（）（3分）` +
 *     A/B/C/D 选项 + `7. 下列对小说艺术技巧和手法的理解与分析…` 时，被彻底截断干净；
 * [2] 选择题选项区块（连续 A./B./C./D.）与分隔标记（【题目】/【思考与练习】/一、选择题）；
 * [3] 安全防误杀：正文内部小节号（1./2. 叙事分段）与文末 `（有删改）` / `——选自《…》` 不被误删。
 *
 * 【红线】只读测试，不触碰 full_md_books.json、614 张原图、merge.js。
 */
import assert from 'node:assert/strict';
import { stripModernReadingQuestions } from '../src/core/doc-picker.js';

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

console.log('\n[1] 现代文尾部题干 + 选项彻底截断');

const SAMPLE_1 = [
  '黄昏的时候，我常常看见父亲蹲在田埂上抽烟。',
  '他的脊背像一张绷紧的弓，又像一条干涸的河床。',
  '（节选自《父亲的背影》，有删改）',
  '6. 下列对小说相关内容的理解与分析，不恰当的一项是（）（3分）',
  'A. 文章以“父亲的背影”为线索，贯穿全文',
  'B. 父亲蹲在田埂抽烟的细节，表现了生活的艰辛',
  'C. 文中运用了比喻的修辞手法',
  'D. 作者对父亲充满了怨恨',
  '7. 下列对小说艺术技巧和手法的理解与分析，不恰当的一项是（）（3分）',
  'A. 开头环境描写渲染了气氛',
  'B. 结尾卒章显志',
  'C. 全文以议论为主',
  'D. 细节描写生动传神',
].join('\n');

t('正文后紧跟题干 + A/B/C/D + 下一题被彻底截断干净', () => {
  const out = stripModernReadingQuestions(SAMPLE_1);
  assert.ok(out.includes('黄昏的时候，我常常看见父亲蹲在田埂上抽烟'), '应保留正文首句');
  assert.ok(out.includes('（节选自《父亲的背影》，有删改）'), '应保留文末出处');
  assert.ok(!out.includes('下列对小说相关内容的理解与分析'), '题干 6 应被截断');
  assert.ok(!out.includes('下列对小说艺术技巧'), '题干 7 应被截断');
  assert.ok(!/^A[.、．]/.test(out.split('\n').map((l) => l.trim()).join('\n')) && !out.includes('A. 文章以'), '选项 A 应被截断');
  assert.ok(!out.includes('D. 作者对父亲充满了怨恨'), '选项 D 应被截断');
});

t('截断后末尾不得残留题号或选项行', () => {
  const out = stripModernReadingQuestions(SAMPLE_1);
  const lines = out.split('\n').map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1];
  assert.ok(!/^\d{1,2}\s*[.、．]/.test(last), '末行不应是题号起始行');
  assert.ok(!/^[A-D]\s*[.、．]/.test(last), '末行不应是选项行');
});

console.log('\n[2] 分隔标记与分类题目标题截断');

t('【思考与练习】标记后整段截断', () => {
  const input = ['这是正文第一段。', '这是正文第二段。', '【思考与练习】', '1. 下列对文章的理解，不正确的一项是', 'A. xx', 'B. yy'].join('\n');
  const out = stripModernReadingQuestions(input);
  assert.ok(out.includes('这是正文第二段。'), '应保留正文');
  assert.ok(!out.includes('【思考与练习】'), '分隔标记应截断');
  assert.ok(!out.includes('下列对文章的理解'), '题干应截断');
});

t('「一、选择题」分类标题后整段截断', () => {
  const input = ['正文段落甲。', '正文段落乙。', '一、选择题', '1. 下列表述正确的一项是（）', 'A. xx', 'B. yy', '二、简答题', '2. 概括本文主旨。'].join('\n');
  const out = stripModernReadingQuestions(input);
  assert.ok(out.includes('正文段落乙。'), '应保留正文');
  assert.ok(!out.includes('一、选择题'), '分类标题应截断');
  assert.ok(!out.includes('概括本文主旨'), '简答题应截断');
});

t('【题目】标记后整段截断', () => {
  const input = ['正文第一句。', '【题目】', '1. 下列词语中，读音完全正确的一项是', 'A. xx', 'B. yy'].join('\n');
  const out = stripModernReadingQuestions(input);
  assert.ok(out.includes('正文第一句。'), '应保留正文');
  assert.ok(!out.includes('【题目】'), '标记应截断');
  assert.ok(!out.includes('读音完全正确'), '题干应截断');
});

console.log('\n[3] 安全防误杀：正文内部小节号与出处');

t('正文内部 1./2. 叙事小节号不被误删', () => {
  const input = [
    '1. 那年冬天，雪下得很大，母亲在门口等了我整整一个下午。',
    '2. 后来我才知道，她怕我回来找不到路，一直没敢合眼。',
    '3. 如今想来，那些日子虽然清苦，却是我一生中最温暖的记忆。',
    '（有删改）',
  ].join('\n');
  const out = stripModernReadingQuestions(input);
  assert.ok(out.includes('1. 那年冬天'), '小节号 1 应保留');
  assert.ok(out.includes('2. 后来我才知道'), '小节号 2 应保留');
  assert.ok(out.includes('3. 如今想来'), '小节号 3 应保留');
  assert.ok(out.includes('（有删改）'), '文末删改说明应保留');
});

t('文末出处与删改说明（节选自/有删改/——选自）完整保留', () => {
  const input = [
    '他站在那里，像一棵沉默的树。',
    '（节选自《故园的树》，有删改）',
  ].join('\n');
  const out = stripModernReadingQuestions(input);
  assert.ok(out.includes('（节选自《故园的树》，有删改）'), '出处应完整保留');
  assert.ok(out.includes('他站在那里'), '正文应保留');
});

t('带分值但无题号信号的行不误删（正文内描述性数字）', () => {
  const input = [
    '他数了数，一共 12 个人，一个不少。',
    '窗外的雨下了整整一夜。',
  ].join('\n');
  const out = stripModernReadingQuestions(input);
  assert.ok(out.includes('一共 12 个人'), '正文数字不应误删');
  assert.ok(out.includes('窗外的雨'), '正文第二句应保留');
});

t('空输入与纯空白安全返回', () => {
  assert.equal(stripModernReadingQuestions(''), '');
  assert.equal(stripModernReadingQuestions('   \n  \n  '), '');
  assert.equal(stripModernReadingQuestions(null), '');
  assert.equal(stripModernReadingQuestions(undefined), '');
});

console.log(`\n通过 ${pass} 项断言`);
