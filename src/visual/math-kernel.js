/**
 * 高中数学底层纯 JS 计算内核（零第三方依赖、零 eval）
 * 覆盖：
 * 1. 数值微积分：一阶/二阶中心差分求导、区间扫描+二分求根/交点
 * 2. 2D 解析几何：点旋转、垂足、对称、线段/直线交点、多边形面积、直线与圆/椭圆/双曲线/抛物线精准解析求交
 * 3. 轻量 3D 投影与立体几何动态截面：透视投影 + 凸多面体与平面精确截交多边形排序
 */
import { compileExpr, findFreeVars } from '../core/expr.js';
import { normalizeEvalExpr, bindExprVars } from '../core/latex-to-plain.js';

/**
 * 编译表达式（AI 容错版）
 *
 * 与裸 compileExpr 的差别：
 * 1. 先把 LaTeX 记法转成纯文本（\frac{u-2}{e^{u+1}} → (u-2)/exp(u+1)）
 * 2. **自动识别真实自变量**（x / u / t …）：求值时把数值绑到该变量上，
 *    不再靠「把所有变量改名成 x」这种会误伤 x*t 的粗暴做法
 * 3. 编译失败不再完全静默：写入 lastCompileError，供模板层给出可见提示
 *
 * 返回的函数支持两种调用方式：
 *   f(数值)      → 把数值绑到自动识别出的自变量上求值
 *   f({ x: 1 })  → 传统 env 形式（若 env 里只有 defaultVar，会自动映射到真实自变量）
 */
export let lastCompileError = '';

/** 读取最近一次 safeCompile 的失败原因（供模板层显示可见提示） */
export function getCompileError() {
  return lastCompileError;
}

/** 探测用的采样点：多取几个，避免函数在 x=1 处恰好无定义就被误判为「表达式非法」 */
const PROBE_POINTS = [1, 2, 0.5, -1, 0.25, 3, 0.1, -2];

/** 选出真实自变量：优先 defaultVar（若表达式里确实用了它），否则取第一个自由变量 */
function pickIndependentVar(vars, defaultVar) {
  if (!vars || !vars.length) return defaultVar || null;
  if (defaultVar && vars.includes(defaultVar)) return defaultVar;
  return vars[0];
}

/** 构造求值环境：自变量取给定值，其余参数变量缺省 0 */
function buildEnv(varName, defaultVar, params, value) {
  const env = {};
  if (varName) env[varName] = value;
  else {
    env.u = value;
    env.t = value;
    env.x = value;
  }
  if (defaultVar && defaultVar !== varName) env[defaultVar] = value;
  for (const p of params) if (!(p in env)) env[p] = 0;
  return env;
}

/** 把编译结果包装成「可识别自变量」的求值函数 */
function makeEvalFn(fn, { varName, defaultVar, text, params }) {
  const evalFn = (arg) => {
    let env;
    if (typeof arg === 'number') {
      env = buildEnv(varName, defaultVar, params, arg);
    } else if (arg && typeof arg === 'object') {
      env = { ...arg };
      const key = varName || defaultVar;
      if (key && !(key in env)) {
        const alt = defaultVar && defaultVar !== key ? defaultVar : null;
        if (alt && alt in env) env[key] = env[alt];
      }
      for (const p of params) if (!(p in env)) env[p] = 0;
    } else {
      env = buildEnv(varName, defaultVar, params, 0);
    }
    return fn(env);
  };
  evalFn.varName = varName;
  evalFn.expr = text;
  evalFn.vars = fn.vars;
  evalFn.params = params;
  return evalFn;
}

/** 编译失败时的兜底函数（同样带上元信息，模板层不会因缺字段报错） */
function makeFallback(fallback, defaultVar, text, varName) {
  const f = () => fallback;
  f.varName = varName || defaultVar || null;
  f.expr = text || '';
  f.vars = new Set();
  f.params = [];
  return f;
}

export function safeCompile(expr, fallback = 0, options = {}) {
  const { defaultVar = 'x', autoConvert = true, allowVars = null } = options || {};
  if (typeof expr === 'number') return makeFallback(expr, defaultVar, String(expr), defaultVar);
  if (typeof expr === 'function') return expr;

  const raw = String(expr ?? '').trim();
  if (!raw) {
    lastCompileError = '表达式为空';
    return makeFallback(fallback, defaultVar, raw, defaultVar);
  }

  const candidates = [];
  let primaryVar = null;
  let primaryParams = [];
  if (autoConvert) {
    const plain = normalizeEvalExpr(raw);
    if (plain) {
      const vars = findFreeVars(plain);
      primaryVar = pickIndependentVar(vars, defaultVar);
      primaryParams = vars.filter((v) => v !== primaryVar);
      candidates.push(plain);
      // 兜底候选：把自变量改名成 defaultVar（老行为），
      // 仅在主候选编译/求值失败时启用
      if (defaultVar && primaryVar && primaryVar !== defaultVar) {
        const bound = bindExprVars(plain, defaultVar, allowVars, null);
        if (bound && bound !== plain) candidates.push(bound);
      }
    }
  }
  if (!candidates.includes(raw)) candidates.push(raw);

  let lastErr = null;
  for (const c of candidates) {
    try {
      const fn = compileExpr(c);
      const vars = findFreeVars(c);
      const varName = pickIndependentVar(vars, defaultVar);
      const params = vars.filter((v) => v !== varName);
      // 严格校验：表达式引用的变量必须能在求值环境中找到，
      // 否则 compileExpr 对未绑定变量返回 0，会得到一条恒定的假曲线
      const unbound = vars.filter((v) => !(v in buildEnv(varName, defaultVar, params, 1)));
      if (unbound.length) {
        lastErr = new Error(`变量未绑定: ${unbound.join(', ')}`);
        continue;
      }
      // 多点探测：只要有一个点能求出有限值就算表达式可用
      // （避免 1/(x-1) 这类在 x=1 处无定义、但本身完全合法的表达式被误杀）
      let probeOk = false;
      for (const p of PROBE_POINTS) {
        const v = fn(buildEnv(varName, defaultVar, params, p));
        if (Number.isFinite(v)) { probeOk = true; break; }
      }
      if (!probeOk) {
        lastErr = new Error(`表达式在 ${varName || defaultVar || 'x'}=1 处无法求值`);
        continue;
      }
      lastCompileError = '';
      return makeEvalFn(fn, { varName, defaultVar, text: c, params });
    } catch (e) {
      lastErr = e;
    }
  }

  lastCompileError = lastErr ? String(lastErr.message || lastErr) : '表达式无法解析';
  if (typeof console !== 'undefined') {
    console.warn('[safeCompile] 表达式编译失败:', raw, lastCompileError);
  }
  return makeFallback(fallback, defaultVar, raw, primaryVar);
}

// ==================== 1. 数值微积分 ====================

export function numDeriv(fn, x, h = 1e-4) {
  const f1 = fn(x + h);
  const f2 = fn(x - h);
  if (!Number.isFinite(f1) || !Number.isFinite(f2)) return NaN;
  return (f1 - f2) / (2 * h);
}

/**
 * 中心差分求导（切线斜率的唯一算法）
 * 步长随 |x| 自适应：x 越大步长越大，兼顾精度与数值稳定性
 */
export function numDerivCentral(fn, x, h = null) {
  const step = h ?? Math.max(1e-6, Math.min(1e-2, Math.abs(x) * 1e-4 + 1e-5));
  const f1 = fn(x + step);
  const f2 = fn(x - step);
  if (!Number.isFinite(f1) || !Number.isFinite(f2)) return NaN;
  return (f1 - f2) / (2 * step);
}

export function numDeriv2(fn, x, h = 1e-3) {
  const fp = fn(x + h);
  const f0 = fn(x);
  const fm = fn(x - h);
  if (!Number.isFinite(fp) || !Number.isFinite(f0) || !Number.isFinite(fm)) return NaN;
  return (fp - 2 * f0 + fm) / (h * h);
}

export function findRoots(fn, xmin, xmax, samples = 240) {
  const roots = [];
  const dx = (xmax - xmin) / samples;
  let px = xmin;
  let py = fn(px);
  for (let i = 1; i <= samples; i++) {
    const cx = xmin + dx * i;
    const cy = fn(cx);
    if (Number.isFinite(py) && Number.isFinite(cy)) {
      if (Math.abs(py) < 1e-7) {
        pushUniqueRoot(roots, px);
      } else if (py * cy < 0) {
        let lo = px;
        let hi = cx;
        let flo = py;
        for (let k = 0; k < 28; k++) {
          const mid = (lo + hi) * 0.5;
          const fm = fn(mid);
          if (!Number.isFinite(fm)) break;
          if (Math.abs(fm) < 1e-9) { lo = hi = mid; break; }
          if (flo * fm <= 0) hi = mid;
          else { lo = mid; flo = fm; }
        }
        pushUniqueRoot(roots, (lo + hi) * 0.5);
      }
    }
    px = cx;
    py = cy;
  }
  return roots;
}

function pushUniqueRoot(arr, x, tol = 1e-3) {
  if (!arr.some((v) => Math.abs(v - x) < tol)) arr.push(x);
}

/**
 * 采样一条曲线，并**过滤掉无效点**（NaN / Infinity / 越界巨值）
 *
 * 这是「绘制前先采样过滤无效点」的唯一入口：所有画曲线的模板都应使用它，
 * 避免把 undefined 画成 0（表现为整幅图「空白」或出现假直线）。
 *
 * @param {(x:number)=>number} fn
 * @param {number} xmin
 * @param {number} xmax
 * @param {number} samples 采样点数
 * @param {object} [opts] { maxAbs } 超出该绝对值视为无效点（默认 1e6）
 * @returns {{points: Array<{x:number,y:number}>, invalid: number, total: number}}
 */
export function sampleCurve(fn, xmin, xmax, samples = 320, opts = {}) {
  const { maxAbs = 1e6 } = opts || {};
  const points = [];
  let invalid = 0;
  const total = Math.max(2, samples | 0);
  for (let i = 0; i <= total; i++) {
    const x = xmin + ((xmax - xmin) * i) / total;
    let y = NaN;
    try {
      y = fn(x);
    } catch {
      y = NaN;
    }
    if (!Number.isFinite(y) || Math.abs(y) > maxAbs) {
      invalid++;
      continue;
    }
    points.push({ x, y });
  }
  return { points, invalid, total: total + 1 };
}

/**
 * 自动计算坐标轴缩放范围（auto-scale）
 *
 * 做法：
 * 1. 先在给定 x 区间上采样并**过滤无效点**（NaN / 无定义域 / 越界巨值）
 * 2. 用「中位数 + 绝对值中位数」估计函数的典型量级 scale，
 *    把 |y| > 8·scale 的离群点（典型来源：竖直渐近线）排除掉，
 *    否则 g(u)=(u-2)/e^(u+1) 这种函数会被 u→-4 处的爆炸值把纵轴撑到 ±120，
 *    曲线主体反而被压成一条平线
 * 3. 按比例留白，并保证最小可视跨度
 *
 * 这一步直接解决「函数图像空白 / 看不见」：值域很小的函数也能撑满画布，
 * 有渐近线的函数则像普通画图工具一样把爆炸段裁掉。
 *
 * @param {(x:number)=>number} fn
 * @param {number} xmin
 * @param {number} xmax
 * @param {object} [opts]
 * @returns {{xmin:number,xmax:number,ymin:number,ymax:number,points:Array,invalid:number,fullYmin:number,fullYmax:number}|null}
 */
export function autoScaleBounds(fn, xmin, xmax, opts = {}) {
  const {
    samples = 360,
    padRatio = 0.16,
    minSpanRatio = 0.08,
    includeOrigin = true,
    maxAbs = 1e4,
    outlierFactor = 8,
  } = opts || {};
  if (!(xmax > xmin)) return null;
  const { points, invalid } = sampleCurve(fn, xmin, xmax, samples, { maxAbs });
  if (points.length < 2) return null;

  const ys = points.map((p) => p.y).sort((a, b) => a - b);
  const fullYmin = ys[0];
  const fullYmax = ys[ys.length - 1];

  // 典型量级：中位数与绝对值中位数取大者（前者抗偏移，后者抗符号抵消）
  const mid = Math.floor(ys.length / 2);
  const median = ys[mid];
  const absYs = ys.map((v) => Math.abs(v)).sort((a, b) => a - b);
  const medAbs = absYs[mid];
  const scale = Math.max(Math.abs(median), medAbs);

  let lo = fullYmin;
  let hi = fullYmax;
  if (scale > 1e-12) {
    const cutoff = scale * outlierFactor;
    const kept = ys.filter((v) => Math.abs(v) <= cutoff);
    // 离群点占比过高时说明函数幅度本来就均匀，此时不该裁剪
    if (kept.length >= ys.length * 0.5 && kept.length >= 2) {
      lo = kept[0];
      hi = kept[kept.length - 1];
    }
  }

  // 最小可视跨度按「典型量级」取相对值：
  // 若用绝对值（例如固定 0.5），像 0.001*x 这种微小值域函数会被再次压成一条平线，
  // 正好抵消了 auto-scale 的意义
  const minSpan = Math.max(1e-12, scale * minSpanRatio);

  // 含原点：只在不会把跨度撑爆 3 倍以上时才把 0 拉进来
  if (includeOrigin) {
    const newLo = Math.min(lo, 0);
    const newHi = Math.max(hi, 0);
    const curSpan = Math.max(hi - lo, scale * 0.001);
    if (newHi - newLo <= curSpan * 3 + 1e-12) {
      lo = newLo;
      hi = newHi;
    }
  }

  let span = hi - lo;
  if (!Number.isFinite(span) || span <= 0) span = minSpan;
  const pad = span * padRatio;
  lo -= pad;
  hi += pad;
  if (hi - lo < minSpan) {
    const c = (hi + lo) / 2;
    lo = c - minSpan / 2;
    hi = c + minSpan / 2;
  }
  return { xmin, xmax, ymin: lo, ymax: hi, points, invalid, fullYmin, fullYmax };
}

/**
 * 取一个「好看」的刻度步长（1 / 2 / 5 × 10^n）
 * auto-scale 后值域可能极小，必须用自适应步长，否则网格会挤成一片或完全消失
 */
export function niceStep(span, targetLines = 6) {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const raw = span / Math.max(2, targetLines);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  let step;
  if (norm <= 1) step = 1;
  else if (norm <= 2) step = 2;
  else if (norm <= 5) step = 5;
  else step = 10;
  const out = step * mag;
  return out > 0 && Number.isFinite(out) ? out : 1;
}

// ==================== 2. 2D 解析几何 ====================

export function dist2D(a, b) {
  if (!a || !b) return NaN;
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function midpoint2D(a, b) {
  if (!a || !b) return null;
  return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
}

export function rotate2D(pt, center, rad) {
  if (!pt || !center) return null;
  const dx = pt.x - center.x;
  const dy = pt.y - center.y;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: center.x + dx * c - dy * s,
    y: center.y + dx * s + dy * c,
  };
}

export function footPointLine(pt, a, b) {
  if (!pt || !a || !b) return null;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return { x: a.x, y: a.y };
  const t = ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / len2;
  return { x: a.x + t * dx, y: a.y + t * dy };
}

export function reflectPointLine(pt, a, b) {
  const f = footPointLine(pt, a, b);
  if (!f) return null;
  return { x: 2 * f.x - pt.x, y: 2 * f.y - pt.y };
}

export function polygonArea(pts) {
  if (!Array.isArray(pts) || pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    if (!p || !q) return NaN;
    sum += p.x * q.y - q.x * p.y;
  }
  return Math.abs(sum) * 0.5;
}

export function intersectLineLine(p1, p2, p3, p4) {
  const x1 = p1.x, y1 = p1.y, x2 = p2.x, y2 = p2.y;
  const x3 = p3.x, y3 = p3.y, x4 = p4.x, y4 = p4.y;
  const denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (Math.abs(denom) < 1e-9) return null;
  const px = ((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / denom;
  const py = ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / denom;
  return { x: px, y: py };
}

/**
 * 直线 P(s) = p0 + s * dir 与常见圆锥曲线的精确解析求交
 * @param {{x:number,y:number}} p0 直线上一点
 * @param {{x:number,y:number}} dir 方向向量（无需单位化）
 * @param {{kind:string, a?:number, b?:number, r?:number, p?:number, cx?:number, cy?:number, axis?:string}} conic
 * @returns {{ points: Array<{x:number,y:number}>, tangent: boolean, delta: number }}
 */
export function intersectLineConic(p0, dir, conic) {
  const dx = dir.x;
  const dy = dir.y;
  const cx = conic.cx || 0;
  const cy = conic.cy || 0;
  const x0 = p0.x - cx;
  const y0 = p0.y - cy;

  let A = 0, B = 0, C = 0;
  const kind = conic.kind || 'ellipse';

  if (kind === 'circle') {
    const r = conic.r || conic.a || 2;
    A = dx * dx + dy * dy;
    B = 2 * (x0 * dx + y0 * dy);
    C = x0 * x0 + y0 * y0 - r * r;
  } else if (kind === 'ellipse') {
    const a = conic.a || 3;
    const b = conic.b || 2;
    const invA2 = 1 / (a * a);
    const invB2 = 1 / (b * b);
    A = dx * dx * invA2 + dy * dy * invB2;
    B = 2 * (x0 * dx * invA2 + y0 * dy * invB2);
    C = x0 * x0 * invA2 + y0 * y0 * invB2 - 1;
  } else if (kind === 'hyperbola') {
    const a = conic.a || 2;
    const b = conic.b || 1.5;
    const invA2 = 1 / (a * a);
    const invB2 = 1 / (b * b);
    A = dx * dx * invA2 - dy * dy * invB2;
    B = 2 * (x0 * dx * invA2 - y0 * dy * invB2);
    C = x0 * x0 * invA2 - y0 * y0 * invB2 - 1;
  } else if (kind === 'parabola') {
    const pVal = conic.p || 2;
    if (conic.axis === 'y') {
      // x^2 = 2py
      A = dx * dx;
      B = 2 * x0 * dx - 2 * pVal * dy;
      C = x0 * x0 - 2 * pVal * y0;
    } else {
      // y^2 = 2px
      A = dy * dy;
      B = 2 * y0 * dy - 2 * pVal * dx;
      C = y0 * y0 - 2 * pVal * x0;
    }
  }

  const pts = [];
  let tangent = false;
  let delta = B * B - 4 * A * C;

  if (Math.abs(A) < 1e-9) {
    // 退化为一次方程（如双曲线渐近线平行或抛物线平行对称轴）
    if (Math.abs(B) > 1e-9) {
      const s = -C / B;
      pts.push({ x: p0.x + s * dx, y: p0.y + s * dy });
    }
    return { points: pts, tangent: false, delta };
  }

  const scaleTol = Math.max(1e-3, Math.abs(A) * 0.015);
  if (Math.abs(delta) <= scaleTol) {
    const s = -B / (2 * A);
    pts.push({ x: p0.x + s * dx, y: p0.y + s * dy });
    tangent = true;
  } else if (delta > 0) {
    const sq = Math.sqrt(delta);
    const s1 = (-B - sq) / (2 * A);
    const s2 = (-B + sq) / (2 * A);
    pts.push(
      { x: p0.x + s1 * dx, y: p0.y + s1 * dy },
      { x: p0.x + s2 * dx, y: p0.y + s2 * dy }
    );
    // 统一按 x 升序（若竖直则按 y 升序）排序，保持 A/B 标签稳定不闪烁
    pts.sort((u, v) => (Math.abs(u.x - v.x) > 1e-4 ? u.x - v.x : u.y - v.y));
  }
  return { points: pts, tangent, delta };
}

/**
 * 裁剪一条无限直线 P0 + s*dir 到矩形视口内，返回两端点 [q1, q2]
 */
export function clipInfiniteLineToBox(p0, dir, { xmin, xmax, ymin, ymax }) {
  const cands = [];
  const push = (x, y) => {
    if (x >= xmin - 1e-6 && x <= xmax + 1e-6 && y >= ymin - 1e-6 && y <= ymax + 1e-6) {
      if (!cands.some((q) => Math.hypot(q.x - x, q.y - y) < 1e-4)) cands.push({ x, y });
    }
  };
  if (Math.abs(dir.x) > 1e-9) {
    for (const bx of [xmin, xmax]) {
      const s = (bx - p0.x) / dir.x;
      push(bx, p0.y + s * dir.y);
    }
  }
  if (Math.abs(dir.y) > 1e-9) {
    for (const by of [ymin, ymax]) {
      const s = (by - p0.y) / dir.y;
      push(p0.x + s * dir.x, by);
    }
  }
  return cands.length >= 2 ? [cands[0], cands[1]] : null;
}

// ==================== 3. 轻量 3D 投影与立体截面算法 ====================

export function vec3Sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function vec3Add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function vec3Scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
export function vec3Dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function vec3Cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
export function vec3Norm(a) {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l < 1e-9 ? [0, 0, 1] : [a[0] / l, a[1] / l, a[2] / l];
}

/**
 * 创建 3D 相机投影器（右手数学坐标系：Z 轴竖直向上）
 */
export function createProj3D({ yaw = 0.62, pitch = 0.42, scale = 95, cx = 260, cy = 150, dist = 6.5 } = {}) {
  const cyw = Math.cos(yaw), syw = Math.sin(yaw);
  const cpt = Math.cos(pitch), spt = Math.sin(pitch);

  // 相机视方向（指向观察者）
  const camDir = [cpt * cyw, cpt * syw, spt];

  function project(pt) {
    const [x, y, z] = pt;
    // 绕 Z 轴转 -yaw 使相机位于 +X 方向
    const x1 = x * cyw + y * syw;
    const y1 = -x * syw + y * cyw;
    const z1 = z;
    // 绕 Y 轴仰角 pitch
    const depth = x1 * cpt + z1 * spt; // 越大越靠近观察者
    const up = -x1 * spt + z1 * cpt;
    const persp = dist / Math.max(1.2, dist - depth * 0.48);
    return {
      sx: cx + y1 * scale * persp,
      sy: cy - up * scale * persp,
      depth,
    };
  }

  return { project, camDir };
}

/**
 * 精确计算平面（由 3 个不共线点 p1, p2, p3 确定）截凸多面体（顶点 + 棱列表）所得的有序截面多边形
 */
export function computePlaneSolidSection(verts, edges, p1, p2, p3) {
  const nRaw = vec3Cross(vec3Sub(p2, p1), vec3Sub(p3, p1));
  if (Math.hypot(...nRaw) < 1e-8) return [];
  const n = vec3Norm(nRaw);
  const d = vec3Dot(n, p1);

  const hits = [];
  const pushUnique = (pt) => {
    if (!hits.some((h) => Math.hypot(h[0] - pt[0], h[1] - pt[1], h[2] - pt[2]) < 1e-4)) {
      hits.push(pt);
    }
  };

  for (const [i, j] of edges) {
    const a = verts[i];
    const b = verts[j];
    const da = vec3Dot(n, a) - d;
    const db = vec3Dot(n, b) - d;
    if (Math.abs(da) < 1e-6 && Math.abs(db) < 1e-6) {
      pushUnique(a);
      pushUnique(b);
    } else if (Math.abs(da) < 1e-6) {
      pushUnique(a);
    } else if (Math.abs(db) < 1e-6) {
      pushUnique(b);
    } else if (da * db < 0) {
      const t = da / (da - db);
      pushUnique([
        a[0] + t * (b[0] - a[0]),
        a[1] + t * (b[1] - a[1]),
        a[2] + t * (b[2] - a[2]),
      ]);
    }
  }

  if (hits.length < 3) return hits;

  // 在截面局部二维正交基 (u, v) 下按极角逆时针排序
  const centroid = [0, 0, 0];
  for (const h of hits) {
    centroid[0] += h[0];
    centroid[1] += h[1];
    centroid[2] += h[2];
  }
  centroid[0] /= hits.length;
  centroid[1] /= hits.length;
  centroid[2] /= hits.length;

  const u = vec3Norm(vec3Sub(hits[0], centroid));
  const v = vec3Cross(n, u);

  hits.sort((a, b) => {
    const ra = vec3Sub(a, centroid);
    const rb = vec3Sub(b, centroid);
    return Math.atan2(vec3Dot(ra, v), vec3Dot(ra, u)) - Math.atan2(vec3Dot(rb, v), vec3Dot(rb, u));
  });

  return hits;
}
