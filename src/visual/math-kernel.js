/**
 * 高中数学底层纯 JS 计算内核（零第三方依赖、零 eval）
 * 覆盖：
 * 1. 数值微积分：一阶/二阶中心差分求导、区间扫描+二分求根/交点
 * 2. 2D 解析几何：点旋转、垂足、对称、线段/直线交点、多边形面积、直线与圆/椭圆/双曲线/抛物线精准解析求交
 * 3. 轻量 3D 投影与立体几何动态截面：透视投影 + 凸多面体与平面精确截交多边形排序
 */
import { compileExpr } from '../core/expr.js';

export function safeCompile(expr, fallback = 0) {
  if (typeof expr === 'number') return () => expr;
  if (typeof expr === 'function') return expr;
  try {
    return compileExpr(expr);
  } catch {
    return () => fallback;
  }
}

// ==================== 1. 数值微积分 ====================

export function numDeriv(fn, x, h = 1e-4) {
  const f1 = fn(x + h);
  const f2 = fn(x - h);
  if (!Number.isFinite(f1) || !Number.isFinite(f2)) return NaN;
  return (f1 - f2) / (2 * h);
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
