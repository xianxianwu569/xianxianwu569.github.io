/**
 * 任务 5：交互动图表达式求值器单元测试
 * 覆盖：自动识别真实自变量 / e^(...)→exp / ln→log / ^→** / 隐式乘号 /
 *       采样过滤无效点 / auto-scale / 中心差分切线斜率
 */
import { normalizeEvalExpr, extractExprVars } from '../src/core/latex-to-plain.js';
import { compileExpr, findFreeVars } from '../src/core/expr.js';
import {
  safeCompile,
  getCompileError,
  numDeriv,
  numDerivCentral,
  sampleCurve,
  autoScaleBounds,
  niceStep,
} from '../src/visual/math-kernel.js';

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS  ${name} ${detail}`); }
  else { fail++; console.log(`  FAIL  ${name} ${detail}`); }
}
const near = (a, b, tol = 1e-9) => Number.isFinite(a) && Math.abs(a - b) < tol;

console.log('=== 1. LaTeX / 纯文本 → 求值表达式归一 ===');
{
  check('\\frac → 分数', normalizeEvalExpr('\\frac{u-2}{e^{u+1}}') === '(u-2)/(exp(u+1))',
    normalizeEvalExpr('\\frac{u-2}{e^{u+1}}'));
  check('\\mathrm{e} → exp', normalizeEvalExpr('\\mathrm{e}^{u+1}') === 'exp(u+1)',
    normalizeEvalExpr('\\mathrm{e}^{u+1}'));
  check('e^(...) → exp(...)', normalizeEvalExpr('e^(u+1)') === 'exp(u+1)',
    normalizeEvalExpr('e^(u+1)'));
  check('e^u → exp(u)', normalizeEvalExpr('e^u') === 'exp(u)', normalizeEvalExpr('e^u'));
  check('^ → **', normalizeEvalExpr('x^2') === 'x**2', normalizeEvalExpr('x^2'));
  check('已有 ** 保持不变', normalizeEvalExpr('x**2') === 'x**2', normalizeEvalExpr('x**2'));
  check('ln 保持函数名', normalizeEvalExpr('ln(x+1)') === 'ln(x+1)', normalizeEvalExpr('ln(x+1)'));
}

console.log('\n=== 2. 隐式乘号 ===');
{
  check('2x → 2*x 求值', near(safeCompile('2x', NaN)(3), 6), `f(3)=${safeCompile('2x', NaN)(3)}`);
  check('xe^x → x*e^x 求值', near(safeCompile('xe^x', NaN)(2), 2 * Math.E ** 2),
    `f(2)=${safeCompile('xe^x', NaN)(2)}`);
  check('2(x+1) 求值', near(safeCompile('2(x+1)', NaN)(3), 8), `f(3)=${safeCompile('2(x+1)', NaN)(3)}`);
  check('2sin(x) 求值', near(safeCompile('2sin(x)', NaN)(Math.PI / 2), 2),
    `f(pi/2)=${safeCompile('2sin(x)', NaN)(Math.PI / 2)}`);
  check('x y 求值', near(safeCompile('x*y', NaN)({ x: 3, y: 4 }), 12),
    `f(3,4)=${safeCompile('x*y', NaN)({ x: 3, y: 4 })}`);
  check('2e^x 求值', near(safeCompile('2e^x', NaN)(1), 2 * Math.E),
    `f(1)=${safeCompile('2e^x', NaN)(1)}`);
  // 标识符不能被误拆
  check('base^2 不被拆', near(safeCompile('base^2', NaN)({ base: 5 }), 25),
    `f(5)=${safeCompile('base^2', NaN)({ base: 5 })}`);
  check('value^2 不被拆', near(safeCompile('value^2', NaN)({ value: 3 }), 9),
    `f(3)=${safeCompile('value^2', NaN)({ value: 3 })}`);
  check('mu^2 不被拆', near(safeCompile('mu^2', NaN)({ mu: 3 }), 9),
    `f(3)=${safeCompile('mu^2', NaN)({ mu: 3 })}`);
}

console.log('\n=== 3. 自由变量识别（函数名/常量不算变量）===');
{
  check('sin/cos 不算变量', JSON.stringify(findFreeVars('sin(x)+cos(x)')) === '["x"]',
    JSON.stringify(findFreeVars('sin(x)+cos(x)')));
  check('pi/e 不算变量', JSON.stringify(findFreeVars('2*pi+e')) === '[]',
    JSON.stringify(findFreeVars('2*pi+e')));
  check('u 是自由变量', JSON.stringify(findFreeVars('(u-2)/exp(u+1)')) === '["u"]',
    JSON.stringify(findFreeVars('(u-2)/exp(u+1)')));
  check('t 是自由变量', JSON.stringify(findFreeVars('sin(t)')) === '["t"]',
    JSON.stringify(findFreeVars('sin(t)')));
  check('带括号的未知调用不算变量', JSON.stringify(findFreeVars('foo(x)')) === '["x"]',
    JSON.stringify(findFreeVars('foo(x)')));
  check('extractExprVars 与 findFreeVars 一致',
    JSON.stringify(extractExprVars('(u-2)/exp(u+1)')) === JSON.stringify(findFreeVars('(u-2)/exp(u+1)')),
    JSON.stringify(extractExprVars('(u-2)/exp(u+1)')));
}

console.log('\n=== 4. 自动识别真实自变量（x / u / t）===');
{
  const fu = safeCompile('(u-2)/(e^(u+1))', NaN, { defaultVar: 'x' });
  check('u 被识别为自变量', fu.varName === 'u', `varName=${fu.varName}`);
  check('u 版求值正确', near(fu(1), -0.1353352832366127), `f(1)=${fu(1)}`);
  check('u 版非恒定曲线', near(fu(0), -0.7357588823428847), `f(0)=${fu(0)}`);

  const ft = safeCompile('sin(t)*t', NaN, { defaultVar: 'x' });
  check('t 被识别为自变量', ft.varName === 't', `varName=${ft.varName}`);
  check('t 版求值正确', near(ft(1), Math.sin(1)), `f(1)=${ft(1)}`);

  const fx = safeCompile('0.25*x^3 - 1.5*x + 0.5', NaN, { defaultVar: 'x' });
  check('x 自变量识别正确', fx.varName === 'x', `varName=${fx.varName}`);
  check('x 版求值正确', near(fx(1), -0.75), `f(1)=${fx(1)}`);

  // 旧式 env 调用也要能用（自动把 env.x 映射到真实自变量 u）
  check('env 形式兼容（x→u 映射）', near(fu({ x: 1 }), -0.1353352832366127),
    `f({x:1})=${fu({ x: 1 })}`);

  // 参数化模式：defaultVar=null 时不识别、不改绑
  const fp = safeCompile('(u-2)/(e^(u+1))', NaN, { defaultVar: null });
  check('defaultVar=null 仍可用 env 求值', near(fp({ u: 1 }), -0.1353352832366127),
    `f(u=1)=${fp({ u: 1 })}`);
}

console.log('\n=== 5. e / ln / ** 的求值语义 ===');
{
  check('e^(x) 等于 Math.exp(x)', near(safeCompile('e^(x)', NaN)(2), Math.exp(2)),
    `f(2)=${safeCompile('e^(x)', NaN)(2)}`);
  check('\\mathrm{e}^{x} 等于 Math.exp(x)',
    near(safeCompile('\\mathrm{e}^{x}', NaN)(2), Math.exp(2)),
    `f(2)=${safeCompile('\\mathrm{e}^{x}', NaN)(2)}`);
  check('ln(x) 等于 Math.log(x)', near(safeCompile('ln(x)', NaN)(2), Math.log(2)),
    `f(2)=${safeCompile('ln(x)', NaN)(2)}`);
  check('x**2 与 x^2 等价',
    near(safeCompile('x**2', NaN)(3), 9) && near(safeCompile('x^2', NaN)(3), 9),
    `**=${safeCompile('x**2', NaN)(3)} ^=${safeCompile('x^2', NaN)(3)}`);
  check('compileExpr 直接支持 **', near(compileExpr('2**3')({}), 8), `${compileExpr('2**3')({})}`);
}

console.log('\n=== 6. 中心差分切线斜率 ===');
{
  const g = safeCompile('(u-2)/(e^(u+1))', NaN, { defaultVar: 'x' });
  const d = numDerivCentral((x) => g(x), 1);
  const want = 2 / Math.E ** 2;
  check('g\'(1) 数值正确', Math.abs(d - want) < 1e-6, `f'(1)=${d} 期望=${want}`);
  check('numDerivCentral 与 numDeriv 结果一致（同一阶）',
    Math.abs(numDeriv((x) => g(x), 1, 1e-5) - numDerivCentral((x) => g(x), 1, 1e-5)) < 1e-6,
    '');
  const q = safeCompile('x^2', NaN, { defaultVar: 'x' });
  check('x^2 在 x=3 的导数 = 6', Math.abs(numDerivCentral((x) => q(x), 3) - 6) < 1e-6,
    `f'(3)=${numDerivCentral((x) => q(x), 3)}`);
  // 极点处中心差分会给出一个巨大的有限值（不是 NaN），
  // 因此「不可导」必须靠函数值本身判定：f(0) 非有限 → 不在定义域内
  const inv = safeCompile('1/x', NaN, { defaultVar: 'x' });
  check('1/x 在 x=0 处函数值非有限（模板据此判定「不在定义域内」）',
    !Number.isFinite(inv(0)), `f(0)=${inv(0)}`);
  check('1/x 在 x=0 处中心差分是巨大有限值（因此必须另判定义域）',
    Number.isFinite(numDerivCentral((x) => inv(x), 0)),
    `f'(0)=${numDerivCentral((x) => inv(x), 0)}`);
  const absf = safeCompile('abs(x)', NaN, { defaultVar: 'x' });
  // 已知局限：|x| 在 0 处的尖点，任何中心差分都会给出 0（对称相消），
  // 数值微分无法识别；模板会把它显示成「驻点」，这是可接受的近似
  check('|x| 在 x=0 处数值导数为 0（尖点：数值微分的固有局限）',
    numDerivCentral((x) => absf(x), 0) === 0,
    `f'(0)=${numDerivCentral((x) => absf(x), 0)}`);
}

console.log('\n=== 7. 采样过滤无效点 ===');
{
  const inv = safeCompile('1/x', NaN, { defaultVar: 'x' });
  const s = sampleCurve((x) => inv(x), -4, 4, 100);
  check('1/x 采样能过滤掉 x=0 的无效点', s.invalid >= 1, `invalid=${s.invalid}`);
  check('1/x 采样全部为有限点', s.points.every((p) => Number.isFinite(p.y)), '');
  const hole = safeCompile('sqrt(x-1)', NaN, { defaultVar: 'x' });
  const s2 = sampleCurve((x) => hole(x), -2, 3, 100);
  check('sqrt(x-1) 左半区被判为无效', s2.invalid > 20, `invalid=${s2.invalid}`);
  check('sqrt(x-1) 右半区全部有效', s2.points.every((p) => p.x >= 1), '');
}

console.log('\n=== 8. auto-scale 自动计算纵轴范围 ===');
{
  const g = safeCompile('(u-2)/(e^(u+1))', NaN, { defaultVar: 'x' });
  const sc = autoScaleBounds((x) => g(x), -4, 4);
  check('auto-scale 返回有效范围', !!sc && Number.isFinite(sc.ymin) && Number.isFinite(sc.ymax), '');
  check('纵轴范围远小于真实爆炸值（抗渐近线离群点）',
    sc.ymin > sc.fullYmin / 5, `ymin=${sc.ymin.toFixed(2)} 真实=${sc.fullYmin.toFixed(2)}`);
  check('纵轴包含 0 附近的有效值', sc.ymin < 0 && sc.ymax > 0, `[${sc.ymin.toFixed(2)}, ${sc.ymax.toFixed(2)}]`);
  check('可见段高度适中（切线斜率 0.27 可见）',
    sc.ymax - sc.ymin < 20, `span=${(sc.ymax - sc.ymin).toFixed(2)}`);

  const poly = safeCompile('0.25*x^3 - 1.5*x + 0.5', NaN, { defaultVar: 'x' });
  const sc2 = autoScaleBounds((x) => poly(x), -4, 4);
  check('普通多项式不被裁剪（范围完全覆盖真实值域）',
    sc2.ymin <= sc2.fullYmin && sc2.ymax >= sc2.fullYmax,
    `[${sc2.ymin.toFixed(1)}, ${sc2.ymax.toFixed(1)}] 真实=[${sc2.fullYmin.toFixed(1)}, ${sc2.fullYmax.toFixed(1)}]`);

  const lin = safeCompile('100*x', NaN, { defaultVar: 'x' });
  const sc3 = autoScaleBounds((x) => lin(x), -4, 4);
  check('线性函数范围正确', near(sc3.ymin, -400 - 128, 1) || sc3.ymin < -400,
    `[${sc3.ymin.toFixed(0)}, ${sc3.ymax.toFixed(0)}]`);

  const tiny = safeCompile('0.001*x', NaN, { defaultVar: 'x' });
  const sc4 = autoScaleBounds((x) => tiny(x), -4, 4);
  check('极小值域函数被放大到可视图（不再是一条平线）',
    sc4.ymax - sc4.ymin > 0.001 && sc4.ymax <= 0.01,
    `[${sc4.ymin.toFixed(5)}, ${sc4.ymax.toFixed(5)}]`);
}

console.log('\n=== 9. niceStep 自适应刻度 ===');
{
  check('跨度 6 → 步长 1', niceStep(6) === 1, `${niceStep(6)}`);
  check('跨度 20 → 步长 5', niceStep(20) === 5, `${niceStep(20)}`);
  check('小步长返回小数', niceStep(0.4) === 0.1, `${niceStep(0.4)}`);
  check('非法输入兜底为 1', niceStep(0) === 1 && niceStep(NaN) === 1, '');
}

console.log('\n=== 10. 目标用例 g(u)=(u-2)/e^(u+1) 端到端 ===');
{
  const fn = safeCompile('\\frac{u-2}{e^{u+1}}', NaN, { defaultVar: 'x' });
  check('无编译错误', getCompileError() === '', `err="${getCompileError()}"`);
  check('识别出真实自变量 u', fn.varName === 'u', `varName=${fn.varName}`);
  check('f(1) = (1-2)/e^2', near(fn(1), -0.1353352832366127), `f(1)=${fn(1)}`);
  check('f(2) = 0', near(fn(2), 0), `f(2)=${fn(2)}`);
  check("f'(1) = 2/e^2", Math.abs(numDerivCentral((x) => fn(x), 1) - 2 / Math.E ** 2) < 1e-6,
    `f'(1)=${numDerivCentral((x) => fn(x), 1)}`);
  const sc = autoScaleBounds((x) => fn(x), -4, 4);
  check('auto-scale 后有效采样点 > 300', sc.points.length > 300, `points=${sc.points.length}`);
}

console.log(`\n=== 结果: ${pass} 通过, ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
