import { latexToPlainExpr, extractExprVars, bindExprVars } from '../src/core/latex-to-plain.js';
import { compileExpr } from '../src/core/expr.js';

let pass = 0, fail = 0;
function check(name, got, want) {
  const ok = String(got) === String(want);
  if (ok) { pass++; console.log(`  PASS  ${name}  → ${got}`); }
  else { fail++; console.log(`  FAIL  ${name}\n        got:  ${got}\n        want: ${want}`); }
}

console.log('=== LaTeX → 纯文本转换 ===');
check('frac', latexToPlainExpr('\\frac{u-2}{e^{u+1}}'), '(u-2)/(e^(u+1))');
check('frac-simple', latexToPlainExpr('\\frac{1}{2}'), '(1)/(2)');
check('dfrac', latexToPlainExpr('\\dfrac{a}{b}'), '(a)/(b)');
check('sqrt', latexToPlainExpr('\\sqrt{x}'), 'sqrt(x)');
check('sqrt-frac', latexToPlainExpr('\\sqrt{\\frac{x}{2}}'), 'sqrt((x)/(2))');
check('mathrm', latexToPlainExpr('\\mathrm{e}^{x+1}'), 'e^(x+1)');
check('cdot', latexToPlainExpr('x \\cdot y'), 'x * y');
check('times', latexToPlainExpr('a \\times b'), 'a * b');
check('dollar-wrap', latexToPlainExpr('$f(x)$'), 'f(x)');
check('dollar-wrap-display', latexToPlainExpr('$$f(x)$$'), 'f(x)');
check('paren-wrap', latexToPlainExpr('\\(f(x)\\)'), 'f(x)');
check('frac-in-dollars', latexToPlainExpr('$\\frac{1}{x}$'), '(1)/(x)');
check('plain', latexToPlainExpr('0.25*x^3 - 1.5*x + 0.5'), '0.25*x^3 - 1.5*x + 0.5');
check('frac-dfrac-nested', latexToPlainExpr('\\frac{\\frac{1}{x}}{2}'), '((1)/(x))/(2)');
check('sup-sub', latexToPlainExpr('x^{2}'), 'x^(2)');
check('text-cmd', latexToPlainExpr('\\text{abc}'), 'abc');
check('minus-unicode', latexToPlainExpr('3 − 2'), '3 - 2');

console.log('\n=== 变量探测 ===');
check('vars-u', extractExprVars('(u-2)/(e^(u+1))').join(','), 'u');
check('vars-x', extractExprVars('0.25*x^3 - 1.5*x + 0.5').join(','), 'x');
check('vars-empty', extractExprVars('2+3').join(','), '');

console.log('\n=== 变量改绑 ===');
check('bind-u-to-x', bindExprVars('(u-2)/(e^(u+1))'), '(x-2)/(e^(x+1))');

console.log('\n=== 端到端：转换后能否被 compileExpr 解析并求导 ===');
function endToEnd(label, latex, expectedAt1) {
  try {
    const plain = bindExprVars(latexToPlainExpr(latex));
    const fn = compileExpr(plain);
    const v = fn({ x: 1 });
    const ok = Math.abs(v - expectedAt1) < 1e-6;
    if (ok) { pass++; console.log(`  PASS  ${label}: plain="${plain}" f(1)=${v}`); }
    else { fail++; console.log(`  FAIL  ${label}: plain="${plain}" f(1)=${v} want ${expectedAt1}`); }
  } catch (e) {
    fail++; console.log(`  FAIL  ${label}: ${e.message}`);
  }
}
// g(x) = (x-2)/e^(x+1)  →  f(1) = (1-2)/e^2 = -0.135335...
endToEnd('g(u)=(u-2)/e^(u+1)', '\\frac{u-2}{e^{u+1}}', -0.1353352832366127);
// f(x)=0.25x^3-1.5x+0.5 → f(1)=0.25-1.5+0.5=-0.75
endToEnd('poly', '0.25*x^3 - 1.5*x + 0.5', -0.75);
// 导数检验：g'(x) 在 x=1 处 = ?  数值中心差分
try {
  const plain = bindExprVars(latexToPlainExpr('\\frac{u-2}{e^{u+1}}'));
  const fn = compileExpr(plain);
  const h = 1e-6;
  const d = (fn({ x: 1 + h }) - fn({ x: 1 - h })) / (2 * h);
  console.log(`  INFO  g'(1) ≈ ${d.toFixed(6)}  (非零 → 曲线与斜率有效)`);
  if (Math.abs(d) > 1e-3) { pass++; console.log('  PASS  导数非零'); }
  else { fail++; console.log('  FAIL  导数为 0，曲线仍是退化的'); }
} catch (e) { fail++; console.log('  FAIL  导数检验异常: ' + e.message); }

console.log(`\n=== 结果: ${pass} 通过, ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
