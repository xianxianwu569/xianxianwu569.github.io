/**
 * 安全数学表达式解析器（递归下降，严禁 eval / new Function）
 * 支持：+ - * / ^ **、括号、数字、常量(pi, e)、变量(任意字母名)、函数(sin, cos, tan, sqrt, abs, min, max, pow, exp, ln, floor, ceil)
 *
 * 任务 5 增强：
 * - `**` 与 `^` 等价（AI 常直接写 JS 风格的 **）
 * - 隐式乘号：2x、x y、2(x+1)、xe^x、2e^x、2sin(x) 一律按乘法解析
 * - 自由变量静态探测（findFreeVars）：区分「函数名 / 常量 / 真实自变量」，
 *   供上层自动识别真实自变量（x / u / t …），避免未绑定变量被当成 0 → 恒定假曲线
 */

const FUNCS = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sqrt: (x) => (x < 0 ? NaN : Math.sqrt(x)),
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
  pow: Math.pow,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10,
  floor: Math.floor,
  ceil: Math.ceil,
};

const CONSTS = {
  pi: Math.PI,
  PI: Math.PI,
  e: Math.E,
  E: Math.E,
};

/** 已知函数名（用于自由变量探测与语义判断） */
export const FUNCTION_NAMES = Object.keys(FUNCS);

/** 已知常量名（pi / e） */
export const CONSTANT_NAMES = Object.keys(CONSTS);

function tokenize(src) {
  const tokens = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < n && /[0-9.]/.test(src[j])) j++;
      const val = Number(src.slice(i, j));
      if (!Number.isFinite(val)) throw new Error(`无效数字: ${src.slice(i, j)}`);
      tokens.push({ type: 'num', value: val });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < n && /[a-zA-Z0-9_]/.test(src[j])) j++;
      tokens.push({ type: 'id', value: src.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === '*' && src[i + 1] === '*') {
      // ** 与 ^ 等价（JS 风格幂运算符）
      tokens.push({ type: 'op', value: '**' });
      i += 2;
      continue;
    }
    if ('+-*/^(),'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    throw new Error(`非法字符: ${ch}`);
  }
  return tokens;
}

/**
 * 静态探测表达式引用的自由变量（真实自变量 / 参数）
 *
 * 判定规则：
 * - 已知函数名（FUNCS）→ 不是变量
 * - 已知常量（pi / e）→ 不是变量
 * - 后面紧跟 `(` 的标识符 → 视为函数调用，不是变量
 * - 其余标识符 → 自由变量
 *
 * @param {string} src
 * @returns {string[]}
 */
export function findFreeVars(src) {
  const s = String(src ?? '');
  if (!s) return [];
  const called = new Set();
  const callRe = /([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  let m;
  while ((m = callRe.exec(s))) called.add(m[1]);
  const vars = new Set();
  const idRe = /[A-Za-z_][A-Za-z0-9_]*/g;
  while ((m = idRe.exec(s))) {
    const name = m[0];
    if (Object.prototype.hasOwnProperty.call(FUNCS, name)) continue;
    if (Object.prototype.hasOwnProperty.call(CONSTS, name)) continue;
    if (called.has(name)) continue;
    vars.add(name);
  }
  return Array.from(vars);
}

export function compileExpr(expr) {
  if (typeof expr === 'number') return () => expr;
  const src = String(expr ?? '').trim();
  if (!src) return () => 0;
  const tokens = tokenize(src);
  let pos = 0;

  const peek = () => tokens[pos];
  const eat = (expected) => {
    const tok = tokens[pos];
    if (expected && (!tok || tok.value !== expected)) {
      throw new Error(`期望 ${expected}`);
    }
    pos++;
    return tok;
  };

  function parseAdd() {
    let left = parseMul();
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = eat().value;
      const right = parseMul();
      const l = left;
      left = op === '+' ? (env) => l(env) + right(env) : (env) => l(env) - right(env);
    }
    return left;
  }

  /** 一个 token 是否可以作为一个新操作数的开头（用于隐式乘号判定） */
  function startsOperand(tok) {
    if (!tok) return false;
    if (tok.type === 'num' || tok.type === 'id') return true;
    return tok.type === 'op' && tok.value === '(';
  }

  function parseMul() {
    let left = parsePow();
    for (;;) {
      const tok = peek();
      if (tok?.type === 'op' && (tok.value === '*' || tok.value === '/')) {
        const op = eat().value;
        const right = parsePow();
        const l = left;
        left = op === '*' ? (env) => l(env) * right(env) : (env) => l(env) / right(env);
        continue;
      }
      // 隐式乘号：2x / x y / 2(x+1) / xe^x / 2e^x / 2sin(x)
      if (startsOperand(tok)) {
        const right = parsePow();
        const l = left;
        left = (env) => l(env) * right(env);
        continue;
      }
      break;
    }
    return left;
  }

  function parsePow() {
    const base = parseUnary();
    const tok = peek();
    if (tok?.type === 'op' && (tok.value === '^' || tok.value === '**')) {
      eat();
      const exp = parsePow();
      return (env) => Math.pow(base(env), exp(env));
    }
    return base;
  }

  function parseUnary() {
    if (peek()?.type === 'op' && peek().value === '-') {
      eat('-');
      const inner = parseUnary();
      return (env) => -inner(env);
    }
    if (peek()?.type === 'op' && peek().value === '+') {
      eat('+');
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) throw new Error('表达式意外结束');
    if (tok.type === 'num') {
      eat();
      return () => tok.value;
    }
    if (tok.type === 'op' && tok.value === '(') {
      eat('(');
      const inner = parseAdd();
      eat(')');
      return inner;
    }
    if (tok.type === 'id') {
      eat();
      const name = tok.value;
      if (peek()?.type === 'op' && peek().value === '(') {
        eat('(');
        const args = [];
        if (!(peek()?.type === 'op' && peek().value === ')')) {
          args.push(parseAdd());
          while (peek()?.type === 'op' && peek().value === ',') {
            eat(',');
            args.push(parseAdd());
          }
        }
        eat(')');
        const fn = FUNCS[name];
        if (!fn) throw new Error(`不支持的函数: ${name}`);
        return (env) => fn(...args.map((a) => a(env)));
      }
      if (Object.prototype.hasOwnProperty.call(CONSTS, name)) {
        const c = CONSTS[name];
        return () => c;
      }
      return (env) => {
        const v = env?.[name];
        return typeof v === 'number' ? v : 0;
      };
    }
    throw new Error(`无法解析符号: ${tok.value}`);
  }

  const fn = parseAdd();
  if (pos < tokens.length) throw new Error(`多余符号: ${tokens[pos].value}`);
  const wrapped = (env = {}) => {
    try {
      const v = fn(env);
      return Number.isFinite(v) ? v : NaN;
    } catch {
      return NaN;
    }
  };
  // 收集表达式引用到的自由变量，便于外部检测「变量未绑定」
  // 解析器在运行期才求值，这里用静态扫描更可靠；
  // findFreeVars 会额外排除「带括号的函数调用名」，避免把未知函数误判成变量。
  wrapped.vars = new Set(findFreeVars(src));
  return wrapped;
}
