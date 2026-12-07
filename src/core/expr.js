/**
 * 安全数学表达式解析器（递归下降，严禁 eval / new Function）
 * 支持：+ - * / ^、括号、数字、常量(pi, e)、变量(任意字母名)、函数(sin, cos, tan, sqrt, abs, min, max, pow, exp, ln, floor, ceil)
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
    if ('+-*/^(),'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    throw new Error(`非法字符: ${ch}`);
  }
  return tokens;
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

  function parseMul() {
    let left = parsePow();
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '/')) {
      const op = eat().value;
      const right = parsePow();
      const l = left;
      left = op === '*' ? (env) => l(env) * right(env) : (env) => l(env) / right(env);
    }
    return left;
  }

  function parsePow() {
    const base = parseUnary();
    if (peek()?.type === 'op' && peek().value === '^') {
      eat('^');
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
  return (env = {}) => {
    try {
      const v = fn(env);
      return Number.isFinite(v) ? v : NaN;
    } catch {
      return NaN;
    }
  };
}
