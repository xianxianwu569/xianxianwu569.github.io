/**
 * LaTeX → 纯文本数学表达式转换器
 *
 * 背景：交互动图（src/visual/templates/*）依赖 src/core/expr.js 的 compileExpr()，
 * 而 compileExpr 只接受纯文本数学（零 LaTeX 支持、零 eval）。
 * AI 生成的可视化参数 expr 常写成 LaTeX（如 \frac{u-2}{e^{u+1}}），
 * 直接喂进去会抛「非法字符: \」，导致曲线空白、斜率显示「—」。
 *
 * 本模块把常见的 LaTeX 记法转成 compileExpr 能解析的纯文本，
 * 例如：
 *   \frac{u-2}{e^{u+1}}  →  (u-2)/(e^(u+1))
 *   \sqrt{x}             →  sqrt(x)
 *   x \cdot y            →  x*y
 *   \mathrm{e}^{x}       →  e^x
 *
 * 转换是「尽力而为」的：无法识别的命令会被安全地降级（去掉反斜杠保留字母），
 * 绝不抛异常，交给 compileExpr 去决定成败。
 *
 * 任务 5 追加：求值前的最终归一 normalizeEvalExpr()
 *   1. LaTeX → 纯文本
 *   2. e^(...) / e^atom / \mathrm{e}^(...) → exp(...)   （等价于 Math.exp）
 *   3. ^ → **（求值器同时接受 ^ 与 **）
 *   4. ln(...) 保持原样，求值器内部映射为 Math.log
 */
import { findFreeVars } from './expr.js';

/** LaTeX 命令 → 纯文本替换表（按长度降序应用，避免 \frac 先被 \f 截断） */
const COMMAND_MAP = {
  // 分数
  dfrac: '\\frac',
  tfrac: '\\frac',
  cfrac: '\\frac',
  frac: '__FRAC__',
  binom: '__FRAC__',
  cbinom: '__FRAC__',
  // 根号
  sqrt: '__SQRT__',
  // 希腊字母与常用符号
  alpha: 'alpha', beta: 'beta', gamma: 'gamma', delta: 'delta',
  epsilon: 'eps', varepsilon: 'eps', zeta: 'zeta', eta: 'eta',
  theta: 'theta', vartheta: 'theta', iota: 'iota', kappa: 'kappa',
  lambda: 'lambda', mu: 'mu', nu: 'nu', xi: 'xi',
  pi: 'pi', rho: 'rho', sigma: 'sigma', tau: 'tau',
  upsilon: 'upsilon', phi: 'phi', varphi: 'phi', chi: 'chi',
  psi: 'psi', omega: 'omega',
  Gamma: 'Gamma', Delta: 'Delta', Theta: 'Theta', Lambda: 'Lambda',
  Xi: 'Xi', Pi: 'Pi', Sigma: 'Sigma', Upsilon: 'Upsilon',
  Phi: 'Phi', Psi: 'Psi', Omega: 'Omega',
  // 运算符
  cdot: '*', times: '*', div: '/', pm: '+-', mp: '+-',
  ast: '*', star: '*', circ: '*', bullet: '*',
  leq: '<=', geq: '>=', neq: '!=', equiv: '==', approx: '~',
  ll: '<', gg: '>', subset: '<', supset: '>',
  infty: 'inf', in: 'in',
  // 逻辑
  land: 'and', lor: 'or', neg: 'not',
  // 函数名
  sin: 'sin', cos: 'cos', tan: 'tan', cot: 'cot', sec: 'sec', csc: 'csc',
  arcsin: 'asin', arccos: 'acos', arctan: 'atan',
  sinh: 'sinh', cosh: 'cosh', tanh: 'tanh',
  log: 'log', ln: 'ln', exp: 'exp', lim: 'lim',
  max: 'max', min: 'min', sup: 'max', inf: 'min', det: 'det',
  // 字体/样式（内容保留，装饰丢弃）
  mathrm: '', mathbf: '', mathit: '', mathsf: '', mathtt: '', mathcal: '',
  mathbb: '', boldsymbol: '', bm: '', operatorname: '',
  text: '', textrm: '',textbf: '',textit: '',textit: '',
  // 装饰
  left: '', right: '', bigl: '', bigr: '', Bigl: '', Bigr: '',
  big: '', Big: '', bigg: '', Bigg: '',
  lbrace: '(', rbrace: ')',
  lbrack: '(', rbrack: ')',
  langle: '(', rangle: ')',
  lfloor: '(', rfloor: ')',
  lceil: '(', rceil: ')',
  quad: ' ', qquad: ' ', ',': ' ', ';': ' ', ':': ' ',
  '!': '', ':': '', ' ': '',
};

/** 需要吞掉参数的命令（后面紧跟的一组 {} 内容整体丢弃） */
const ARG_DROPPED = new Set([
  'left', 'right', 'bigl', 'bigr', 'Bigl', 'Bigr', 'bigg', 'Bigg',
  'overline', 'underline', 'widehat', 'widetilde', 'vec', 'hat', 'bar',
  'dot', 'ddot', 'tilde', 'acute', 'grave', 'breve', 'check', 'mathring',
  'displaystyle', 'textstyle', 'scriptstyle', 'limits', 'nolimits',
  'phantom', 'hphantom', 'vphantom',
]);

/** 字体/文本命令：装饰丢弃，但 {} 内容必须保留（如 \mathrm{e} → e，\text{abc} → abc） */
const ARG_KEEP_CONTENT = new Set([
  'mathrm', 'mathbf', 'mathit', 'mathsf', 'mathtt', 'mathcal', 'mathbb',
  'boldsymbol', 'bm', 'operatorname', 'text', 'textrm', 'textbf', 'textit',
]);

/** 需要吞掉一个参数的命令（后面紧跟的单个 token） */
const ARG_ONE = new Set([
  'sqrt', 'overline', 'underline', 'widehat', 'widetilde', 'vec', 'hat', 'bar',
  'dot', 'ddot', 'tilde', 'acute', 'grave', 'breve', 'check', 'mathring',
  'lim', 'max', 'min', 'log', 'ln', 'exp', 'sin', 'cos', 'tan', 'det',
  'begin', 'end', 'binom', 'choose',
]);

/** 读取一个 {...} 分组的内容，返回 [内容, 结束位置] */
function readBraced(src, start) {
  if (src[start] !== '{') return [null, start];
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return [src.slice(start + 1, i), i + 1];
    }
  }
  return [src.slice(start + 1), src.length];
}

/** 读取一个 单字符 参数 */
function readSingleArg(src, start) {
  const ch = src[start];
  if (ch === undefined || ch === '\\') return [null, start];
  return [ch, start + 1];
}

/**
 * 把 LaTeX 数学记法转换为纯文本表达式
 * @param {string} raw
 * @returns {string}
 */
export function latexToPlainExpr(raw) {
  if (raw === null || raw === undefined) return '';
  let src = String(raw).trim();
  if (!src) return '';

  // 1) 去掉数学定界符
  src = src.replace(/^\$\$([\s\S]*?)\$\$$/, '$1')
           .replace(/^\$([\s\S]*?)\$$/, '$1')
           .replace(/^\\\[([\s\S]*?)\\\]$/, '$1')
           .replace(/^\\\(([\s\S]*?)\\\)$/, '$1')
           .trim();
  if (!src) return '';

  // 2) 逐字符扫描，处理命令与花括号分组
  let out = '';
  let i = 0;
  const n = src.length;

  while (i < n) {
    const ch = src[i];

    // 注释与换行
    if (ch === '%') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '\n') {
      out += ' ';
      i++;
      continue;
    }

    // 转义字符 \{ \} \_ \# \$ 等
    if (ch === '\\' && i + 1 < n) {
      const cmd = src.slice(i + 1);
      const m = cmd.match(/^[a-zA-Z]+/);
      if (m) {
        const name = m[0];
        i += 1 + name.length;

        if (name === 'frac' || name === 'dfrac' || name === 'tfrac' ||
            name === 'cfrac' || name === 'binom' || name === 'choose') {
          const [num, afterNum] = readBraced(src, i);
          let numText = num;
          let rest = afterNum;
          if (num === null) {
            const [s, afterS] = readSingleArg(src, i);
            numText = s ?? '';
            rest = afterS;
          }
          i = rest;
          const [den, afterDen] = readBraced(src, i);
          let denText = den;
          i = afterDen;
          if (den === null) {
            const [s, afterS] = readSingleArg(src, i);
            denText = s ?? '';
            i = afterS;
          }
          out += `(${latexToPlainExpr(numText)})/(${latexToPlainExpr(denText)})`;
          continue;
        }

        if (name === 'sqrt') {
          let arg = '';
          i = skipSpaces(src, i);
          // \sqrt[3]{x} 根指数
          if (src[i] === '[') {
            const close = src.indexOf(']', i);
            i = close >= 0 ? close + 1 : n;
          }
          const [g, afterG] = readBraced(src, i);
          if (g === null) {
            const [s, afterS] = readSingleArg(src, i);
            arg = s ?? '';
            i = afterS;
          } else {
            arg = g;
            i = afterG;
          }
          out += `sqrt(${latexToPlainExpr(arg)})`;
          continue;
        }

        if (ARG_KEEP_CONTENT.has(name)) {
          i = skipSpaces(src, i);
          if (src[i] === '{') {
            const [g, after] = readBraced(src, i);
            i = after;
            out += latexToPlainExpr(g);
            continue;
          }
          // 单字符参数
          const [s, afterS] = readSingleArg(src, i);
          i = afterS;
          out += s ?? '';
          continue;
        }

        if (ARG_DROPPED.has(name)) {
          i = skipSpaces(src, i);
          if (src[i] === '{') {
            const [, after] = readBraced(src, i);
            i = after;
          } else if (src[i] === '\\') {
            // \left( 之类：吞掉命令本身
            const m2 = src.slice(i + 1).match(/^[a-zA-Z]+/);
            i += 1 + (m2 ? m2[0].length : 1);
          } else {
            i += 1;
          }
          continue;
        }

        if (ARG_ONE.has(name)) {
          i = skipSpaces(src, i);
          if (src[i] === '{') {
            const [g, after] = readBraced(src, i);
            i = after;
            // 函数名保留，但参数内容要转换
            const fnName = COMMAND_MAP[name] || name;
            out += `${fnName}(${latexToPlainExpr(g)})`;
            continue;
          }
          out += COMMAND_MAP[name] || name;
          continue;
        }

        // 普通命令
        const mapped = COMMAND_MAP[name];
        if (mapped === undefined) {
          // 未知命令：保留字母本体（\alpha → alpha），去掉反斜杠
          out += name;
        } else {
          out += mapped;
        }
        continue;
      }

      // 转义单字符：\{ \} \_ \% \$ \\
      const esc = src[i + 1];
      if (esc === '{' || esc === '}' || esc === '_' || esc === '%' || esc === '$' || esc === '#' || esc === '&') {
        out += esc === '_' ? '_' : esc === '%' ? '%' : esc;
        i += 2;
        continue;
      }
      if (esc === '\\') {
        out += ' ';
        i += 2;
        continue;
      }
      if (esc === ',') {
        out += ' ';
        i += 2;
        continue;
      }
      if (esc === ';') {
        out += ' ';
        i += 2;
        continue;
      }
      // 未知转义：丢弃反斜杠
      out += esc;
      i += 2;
      continue;
    }

    // 花括号分组：保留内容（去掉括号本身）
    if (ch === '{') {
      // 上标/下标后紧跟的分组必须加括号，否则 x^{2+3} 会变成 x^2+3（优先级错误）
      const prev = out[out.length - 1];
      if (prev === '^' || prev === '_') {
        const [g, after] = readBraced(src, i);
        out += `(${latexToPlainExpr(g)})`;
        i = after;
        continue;
      }
      const [g, after] = readBraced(src, i);
      out += latexToPlainExpr(g);
      i = after;
      continue;
    }
    if (ch === '}') {
      i++;
      continue;
    }

    // 上下标：x^2 / x_1 → x^2 / x_1（保留，compileExpr 支持 ^；_ 需转换）
    if (ch === '_') {
      i++;
      i = skipSpaces(src, i);
      if (src[i] === '{') {
        const [g, after] = readBraced(src, i);
        out += `_${g}`;
        i = after;
      } else if (src[i] !== undefined) {
        out += `_${src[i]}`;
        i++;
      }
      continue;
    }

    // 特殊字符映射
    if (ch === '−') { out += '-'; i++; continue; }
    if (ch === '×') { out += '*'; i++; continue; }
    if (ch === '÷') { out += '/'; i++; continue; }
    if (ch === '≤') { out += '<='; i++; continue; }
    if (ch === '≥') { out += '>='; i++; continue; }
    if (ch === '≠') { out += '!='; i++; continue; }
    if (ch === '≈') { out += '~'; i++; continue; }
    if (ch === '∞') { out += 'inf'; i++; continue; }
    if (ch === 'π') { out += 'pi'; i++; continue; }
    if (ch === '√') { out += 'sqrt'; i++; continue; }
    if (ch === '，') { out += ','; i++; continue; }
    if (ch === '（') { out += '('; i++; continue; }
    if (ch === '）') { out += ')'; i++; continue; }

    out += ch;
    i++;
  }

  return out.replace(/\s+/g, ' ').trim();
}

function skipSpaces(src, i) {
  while (i < src.length && /\s/.test(src[i])) i++;
  return i;
}

/**
 * 把欧拉数幂记法改写成 exp(...)：等价于 Math.exp，且不依赖求值器对 e 常量的处理
 *
 *   e^(u+1)      → exp(u+1)
 *   e^u          → exp(u)
 *   \mathrm{e}^x → exp(x)
 *   2e^x         → 2exp(x)   （隐式乘号由求值器补全）
 *
 * 只处理小写 e（E 常被用作电场/能量等物理量，保持原样由求值器当常量处理）。
 */
function rewriteEulerExp(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === 'e' && src[i + 1] === '^') {
      const prev = i > 0 ? src[i - 1] : '';
      // 前一个字符是字母/下划线 → 属于标识符内部（如 base^2 / xe^x），不处理
      if (!/[A-Za-z_]/.test(prev)) {
        if (src[i + 2] === '(') {
          // e^(...) → exp(...)，括号已就位，只需去掉 ^
          out += 'exp';
          i += 2;
          continue;
        }
        const m = /^[A-Za-z0-9.]+/.exec(src.slice(i + 2));
        if (m) {
          out += `exp(${m[0]})`;
          i += 2 + m[0].length;
          continue;
        }
      }
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * 拆分「单字母 + e + ^」的隐式乘号：xe^x → x*e^x
 *
 * 只在 e 前面那个字符**不是字母/下划线**时才拆，
 * 这样 base^2 / mu^2 / value^2 这类合法标识符不会被拆坏。
 */
function splitEulerImplicit(src) {
  return src.replace(/(?<![A-Za-z_])([A-Za-z0-9_])([eE])(\^)/g, '$1*$2$3');
}

/**
 * 生成「给人看的」表达式文本（Canvas 上无法渲染 LaTeX，读数卡里用这个）
 *
 * 例如 \frac{u-2}{e^{u+1}} → (u-2)/(e^(u+1))
 * 与 normalizeEvalExpr 的区别：不做 exp() 改写、不把 ^ 变成 **，保持数学原貌
 */
export function latexToDisplayText(raw) {
  const s = latexToPlainExpr(raw);
  if (!s) return String(raw ?? '');
  return s.replace(/\*\*/g, '^');
}

/**
 * 求值前的最终归一（任务 5）
 *
 * @param {string} raw 原始表达式（可能是 LaTeX，也可能是纯文本）
 * @returns {string} 可直接喂给 compileExpr 的纯文本表达式
 */
export function normalizeEvalExpr(raw) {
  let s = latexToPlainExpr(raw);
  if (!s) return '';
  s = rewriteEulerExp(s);
  s = splitEulerImplicit(s);
  s = s.replace(/\^/g, '**');
  return s;
}

/**
 * 探测表达式中出现的变量名（用于把 AI 的 u/t 等改绑到模板默认变量）
 *
 * 复用 expr.js 的 findFreeVars：函数名（sin/cos/…）、常量（pi/e）、
 * 以及「带括号的未知调用名」都不会被误判成变量。
 */
export function extractExprVars(expr) {
  return findFreeVars(expr);
}

/**
 * 把表达式中的变量统一改绑为默认变量（默认 x）。
 * 典型场景：AI 给出 g(u) = (u-2)/e^(u+1)，而模板按 x 取样。
 * @param {string} expr
 * @param {string} defaultVar
 * @param {string[]|null} allowVars 保留原名、不改绑的变量白名单（如参数化用的 u/t）
 * @param {string|null} keepVar 额外保留原名、不改绑的变量（如已识别出的真实自变量）
 */
export function bindExprVars(expr, defaultVar = 'x', allowVars = null, keepVar = null) {
  const keep = new Set(allowVars || []);
  if (keepVar) keep.add(keepVar);
  const vars = extractExprVars(expr);
  if (!vars.length) return expr;
  let out = String(expr);
  for (const v of vars) {
    if (v === defaultVar) continue;
    if (keep.has(v)) continue;
    const esc = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // 自定义词边界：前后不能是字母/数字/下划线
    // （\b 对 xu、u2 这类相邻写法不够严谨）
    const re = new RegExp(`(^|[^A-Za-z0-9_])${esc}(?![A-Za-z0-9_])`, 'g');
    out = out.replace(re, (m, p1) => `${p1}${defaultVar}`);
  }
  return out;
}
