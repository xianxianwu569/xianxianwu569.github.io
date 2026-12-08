import { stripLeadingQuestionIndex } from '../src/core/dom.js';

let pass = 0, fail = 0;
function check(name, got, want) {
  if (String(got) === String(want)) {
    pass++;
    console.log(`  PASS  ${name}  → ${JSON.stringify(got)}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}\n        got:  ${JSON.stringify(got)}\n        want: ${JSON.stringify(want)}`);
  }
}

console.log('=== 半角括号编号 ===');
check('(1) 求速度', stripLeadingQuestionIndex('(1) 求速度'), '求速度');
check('(12) 求速度', stripLeadingQuestionIndex('(12) 求速度'), '求速度');
check('(1)求速度（无空格）', stripLeadingQuestionIndex('(1)求速度'), '求速度');
check('( 1 ) 求速度', stripLeadingQuestionIndex('( 1 ) 求速度'), '求速度');

console.log('\n=== 全角括号编号 ===');
check('（1）求速度', stripLeadingQuestionIndex('（1）求速度'), '求速度');
check('（12）求速度', stripLeadingQuestionIndex('（12）求速度'), '求速度');

console.log('\n=== 数字点/顿号/括号编号 ===');
check('1. 求速度', stripLeadingQuestionIndex('1. 求速度'), '求速度');
check('1、求速度', stripLeadingQuestionIndex('1、求速度'), '求速度');
check('1) 求速度', stripLeadingQuestionIndex('1) 求速度'), '求速度');
check('1）求速度', stripLeadingQuestionIndex('1）求速度'), '求速度');
check('12. 已知如图', stripLeadingQuestionIndex('12. 已知如图'), '已知如图');

console.log('\n=== 应保留的内容（不能误伤）===');
check('无编号文本', stripLeadingQuestionIndex('求物块的速度'), '求物块的速度');
check('空串', stripLeadingQuestionIndex(''), '');
check('null', stripLeadingQuestionIndex(null), '');
check('undefined', stripLeadingQuestionIndex(undefined), '');
check('0 值', stripLeadingQuestionIndex(0), '');

console.log('\n=== 不应剥离的形态 ===');
check('句中的编号不动', stripLeadingQuestionIndex('求 x，当 (1) 时'), '求 x，当 (1) 时');
check('小数不是编号', stripLeadingQuestionIndex('1.5 m/s 的速度'), '1.5 m/s 的速度');
check('字母编号不动', stripLeadingQuestionIndex('A. 选项'), 'A. 选项');
check('公式不动', stripLeadingQuestionIndex('$x=1$'), '$x=1$');

console.log(`\n=== 结果: ${pass} 通过, ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
