import { safeCompile, getCompileError, numDeriv } from '../src/visual/math-kernel.js';

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS  ${name} ${detail}`); }
  else { fail++; console.log(`  FAIL  ${name} ${detail}`); }
}

console.log('=== safeCompile：LaTeX 自动转换 ===');
{
  const fn = safeCompile('\\frac{u-2}{e^{u+1}}', NaN, { defaultVar: 'x' });
  const v = fn({ x: 1 });
  check('LaTeX frac 可求值', Math.abs(v - -0.1353352832366127) < 1e-9, `f(1)=${v}`);
  check('LaTeX frac 无编译错误', getCompileError() === '', `err="${getCompileError()}"`);
}

console.log('\n=== safeCompile：变量改绑（u → x）===');
{
  const fn = safeCompile('(u-2)/(e^(u+1))', NaN, { defaultVar: 'x' });
  const v = fn({ x: 1 });
  check('u 已改绑到 x', Math.abs(v - -0.1353352832366127) < 1e-9, `f(1)=${v}`);
  // 若未改绑，u 未绑定 → 常量 -0.73576，导数恒 0
  const d = numDeriv((x) => fn({ x }), 1);
  check('改绑后导数非零', Math.abs(d) > 1e-3, `f'(1)=${d.toFixed(6)}`);
}

console.log('\n=== safeCompile：defaultVar=null 时不���绑 ===');
{
  const fn = safeCompile('(u-2)/(e^(u+1))', NaN, { defaultVar: null });
  const v = fn({ u: 1 });
  check('u 保持原名可用', Math.abs(v - -0.1353352832366127) < 1e-9, `f(u=1)=${v}`);
}

console.log('\n=== safeCompile：纯文本表达式不受影响 ===');
{
  const fn = safeCompile('0.25*x^3 - 1.5*x + 0.5', NaN, { defaultVar: 'x' });
  check('多项式求值正确', Math.abs(fn({ x: 1 }) - -0.75) < 1e-9, `f(1)=${fn({ x: 1 })}`);
  check('多项式无编译错误', getCompileError() === '', `err="${getCompileError()}"`);
}

console.log('\n=== safeCompile：失败不再静默 ===');
{
  const fn = safeCompile('@@@bad$$$', 42, { defaultVar: 'x' });
  check('失败时返回 fallback', fn({ x: 1 }) === 42, `val=${fn({ x: 1 })}`);
  check('失败时记录错误信息', getCompileError() !== '', `err="${getCompileError()}"`);
}

console.log('\n=== safeCompile：数字与函数直传 ===');
{
  check('number 直传', safeCompile(3.5, 0)({}) === 3.5);
  const f = (env) => env.x * 2; // 直传的函数按 env 取值（与 compileExpr 约定一致）
  check('function 直传', safeCompile(f, 0)({ x: 1 }) === 2);
}

console.log(`\n=== 结果: ${pass} 通过, ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
