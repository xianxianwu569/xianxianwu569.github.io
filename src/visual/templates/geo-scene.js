/**
 * 声明式动态几何场景引擎（geo_scene — 轻量版纯前端 GeoGebra）
 * AI 只需声明点/动点/旋转点/中点/垂足/对称点/直线/点斜动直线/切线/显函数/参数曲线/圆锥曲线/交点/多边形/夹角/轨迹留痕与实时读数，
 * 前端自动求解坐标、实时留痕、检测相切临界并渲染高清暖纸质 Canvas 动图。
 */
import { setupCanvas, makeWorld, drawAxes, drawText, drawDot, drawReadoutBox, drawConic } from './kit.js';
import {
  safeCompile,
  numDeriv,
  findRoots,
  dist2D,
  midpoint2D,
  rotate2D,
  footPointLine,
  reflectPointLine,
  polygonArea,
  intersectLineLine,
  intersectLineConic,
  clipInfiniteLineToBox,
} from '../math-kernel.js';

function resolveColor(key, pal, fallback) {
  if (!key) return fallback;
  if (key.startsWith('#') || key.startsWith('rgb')) return key;
  return pal[key] || fallback;
}

export default {
  id: 'geo_scene',
  name: '通用动态几何场景（geo_scene）',
  defaultDomain: 'math_conic',

  create(canvas, params = {}, pal, sliderCfg = {}) {
    const bounds = params.bounds || { xmin: -5, xmax: 5, ymin: -3.5, ymax: 3.5 };
    const equalAspect = params.equalAspect !== false;
    const objects = Array.isArray(params.objects) ? params.objects : [];
    const readouts = Array.isArray(params.readouts) ? params.readouts : [];
    const varName = params.varName || sliderCfg?.name || 't';
    const sliderMin = Number(sliderCfg?.min ?? -2);
    const sliderMax = Number(sliderCfg?.max ?? 2);

    // 预编译所有表达式，避免每帧重复词法分析
    // 注意：xExpr/yExpr/uExpr 是参数化表达式，主变量是 u（保留原名，不改绑到 x）
    const compiled = objects.map((obj) => {
      const c = { ...obj };
      if (obj.x !== undefined) c._x = safeCompile(obj.x, 0, { defaultVar: null });
      if (obj.y !== undefined) c._y = safeCompile(obj.y, 0, { defaultVar: null });
      if (obj.slope !== undefined) c._slope = safeCompile(obj.slope, 0, { defaultVar: null });
      if (obj.angleDeg !== undefined) c._angleDeg = safeCompile(obj.angleDeg, 0, { defaultVar: null });
      if (obj.angleRad !== undefined) c._angleRad = safeCompile(obj.angleRad, 0, { defaultVar: null });
      if (obj.expr !== undefined) c._expr = safeCompile(obj.expr, NaN, { defaultVar: null });
      if (obj.xExpr !== undefined) c._xExpr = safeCompile(obj.xExpr, NaN, { defaultVar: null });
      if (obj.yExpr !== undefined) c._yExpr = safeCompile(obj.yExpr, NaN, { defaultVar: null });
      if (obj.uExpr !== undefined) c._uExpr = safeCompile(obj.uExpr, 0, { defaultVar: null });
      return c;
    });

    function lookupRef(ref, state) {
      if (!ref) return null;
      if (typeof ref === 'object' && typeof ref.x === 'number') return ref;
      const s = String(ref);
      const m = s.match(/^([^[\]]+)\[(\d+)\]$/);
      if (m) {
        const arr = state.get(m[1]);
        if (arr && Array.isArray(arr.points)) return arr.points[Number(m[2])] || null;
        return null;
      }
      const item = state.get(s);
      if (!item) return null;
      if (item.kind === 'point') return item.pt;
      return item;
    }

    function evalScene(val) {
      const env = { t: val, k: val, x0: val, theta: val, a: val, m: val, [varName]: val };
      const state = new Map();

      for (const obj of compiled) {
        const id = obj.id;
        if (obj.kind === 'conic') {
          state.set(id, { kind: 'conic', conic: { kind: obj.conic || 'ellipse', a: obj.a, b: obj.b, r: obj.r, p: obj.p, cx: obj.cx || 0, cy: obj.cy || 0, axis: obj.axis }, def: obj });
        } else if (obj.kind === 'func') {
          const fn = (x) => obj._expr({ ...env, x });
          state.set(id, { kind: 'func', fn, def: obj });
        } else if (obj.kind === 'param_curve') {
          const fn = (u) => ({ x: obj._xExpr({ ...env, u }), y: obj._yExpr({ ...env, u }) });
          state.set(id, { kind: 'param_curve', fn, umin: obj.umin ?? 0, umax: obj.umax ?? Math.PI * 2, def: obj });
        } else if (obj.kind === 'point') {
          const pt = { x: obj._x ? obj._x(env) : 0, y: obj._y ? obj._y(env) : 0 };
          state.set(id, { kind: 'point', pt, def: obj });
        } else if (obj.kind === 'point_on_curve') {
          const target = state.get(obj.curve);
          let pt = null;
          if (target?.kind === 'func') {
            const x = obj._x ? obj._x(env) : val;
            const y = target.fn(x);
            if (Number.isFinite(y)) pt = { x, y };
          } else if (target?.kind === 'param_curve') {
            const u = obj._uExpr ? obj._uExpr(env) : val;
            pt = target.fn(u);
          } else if (target?.kind === 'conic') {
            const u = obj._uExpr ? obj._uExpr(env) : val;
            const c = target.conic;
            if (c.kind === 'circle') pt = { x: c.cx + (c.r || 2) * Math.cos(u), y: c.cy + (c.r || 2) * Math.sin(u) };
            else if (c.kind === 'ellipse') pt = { x: c.cx + (c.a || 3) * Math.cos(u), y: c.cy + (c.b || 2) * Math.sin(u) };
            else if (c.kind === 'parabola') pt = c.axis === 'y' ? { x: c.cx + u, y: c.cy + (u * u) / (2 * (c.p || 2)) } : { x: c.cx + (u * u) / (2 * (c.p || 2)), y: c.cy + u };
          }
          state.set(id, { kind: 'point', pt, def: obj });
        } else if (obj.kind === 'midpoint') {
          const [r1, r2] = obj.of || [];
          const pt = midpoint2D(lookupRef(r1, state), lookupRef(r2, state));
          state.set(id, { kind: 'point', pt, def: obj });
        } else if (obj.kind === 'rotate_point') {
          const p = lookupRef(obj.of, state);
          const c = lookupRef(obj.center, state) || { x: 0, y: 0 };
          const rad = obj._angleRad ? obj._angleRad(env) : ((obj._angleDeg ? obj._angleDeg(env) : val) * Math.PI) / 180;
          state.set(id, { kind: 'point', pt: rotate2D(p, c, rad), def: obj });
        } else if (obj.kind === 'foot' || obj.kind === 'reflect') {
          const p = lookupRef(obj.of, state);
          const line = state.get(obj.line);
          let pt = null;
          if (p && line?.p0 && line?.dir) {
            const p2 = { x: line.p0.x + line.dir.x, y: line.p0.y + line.dir.y };
            pt = obj.kind === 'foot' ? footPointLine(p, line.p0, p2) : reflectPointLine(p, line.p0, p2);
          }
          state.set(id, { kind: 'point', pt, def: obj });
        } else if (obj.kind === 'line_point_slope') {
          const p0 = lookupRef(obj.through, state) || { x: 0, y: 0 };
          let dir;
          if (obj._angleDeg) {
            const rad = (obj._angleDeg(env) * Math.PI) / 180;
            dir = { x: Math.cos(rad), y: Math.sin(rad) };
          } else {
            const k = obj._slope ? obj._slope(env) : val;
            dir = Number.isFinite(k) && Math.abs(k) < 1e4 ? { x: 1, y: k } : { x: 0, y: 1 };
          }
          state.set(id, { kind: 'line', p0, dir, mode: 'infinite', def: obj });
        } else if (obj.kind === 'line' || obj.kind === 'segment' || obj.kind === 'ray') {
          const p1 = lookupRef(obj.from, state);
          const p2 = lookupRef(obj.to, state);
          if (p1 && p2) {
            state.set(id, { kind: 'line', p0: p1, p1: p2, dir: { x: p2.x - p1.x, y: p2.y - p1.y }, mode: obj.kind, def: obj });
          } else {
            state.set(id, { kind: 'line', p0: null, dir: null, mode: obj.kind, def: obj });
          }
        } else if (obj.kind === 'tangent_line') {
          const fnObj = state.get(obj.func);
          if (fnObj?.kind === 'func') {
            const x0 = obj._x ? obj._x(env) : val;
            const y0 = fnObj.fn(x0);
            const k = numDeriv(fnObj.fn, x0);
            if (Number.isFinite(y0) && Number.isFinite(k)) {
              state.set(id, { kind: 'line', p0: { x: x0, y: y0 }, dir: { x: 1, y: k }, slope: k, mode: 'infinite', def: obj });
            }
          }
        } else if (obj.kind === 'intersections') {
          const [idA, idB] = obj.of || [];
          const a = state.get(idA);
          const b = state.get(idB);
          let res = { points: [], tangent: false };
          if (a && b) {
            if (a.kind === 'line' && b.kind === 'conic' && a.p0 && a.dir) {
              res = intersectLineConic(a.p0, a.dir, b.conic);
            } else if (b.kind === 'line' && a.kind === 'conic' && b.p0 && b.dir) {
              res = intersectLineConic(b.p0, b.dir, a.conic);
            } else if (a.kind === 'line' && b.kind === 'line' && a.p0 && b.p0) {
              const pt = intersectLineLine(
                a.p0, { x: a.p0.x + a.dir.x, y: a.p0.y + a.dir.y },
                b.p0, { x: b.p0.x + b.dir.x, y: b.p0.y + b.dir.y }
              );
              if (pt) res = { points: [pt], tangent: false };
            } else if ((a.kind === 'line' && b.kind === 'func') || (b.kind === 'line' && a.kind === 'func')) {
              const ln = a.kind === 'line' ? a : b;
              const fn = a.kind === 'func' ? a.fn : b.fn;
              if (ln.p0 && ln.dir && Math.abs(ln.dir.x) > 1e-6) {
                const k = ln.dir.y / ln.dir.x;
                const diff = (x) => fn(x) - (ln.p0.y + k * (x - ln.p0.x));
                const xs = findRoots(diff, bounds.xmin, bounds.xmax, 200);
                res = { points: xs.map((x) => ({ x, y: fn(x) })), tangent: xs.length === 1 };
              }
            }
          }
          state.set(id, { kind: 'intersections', points: res.points, tangent: res.tangent, def: obj });
        } else if (obj.kind === 'polygon') {
          const pts = (obj.points || []).map((r) => lookupRef(r, state)).filter(Boolean);
          state.set(id, { kind: 'polygon', points: pts, area: polygonArea(pts), def: obj });
        } else if (obj.kind === 'angle_arc') {
          const a = lookupRef(obj.a, state);
          const v = lookupRef(obj.vertex, state);
          const b = lookupRef(obj.b, state);
          state.set(id, { kind: 'angle_arc', a, v, b, def: obj });
        }
      }
      return { state, env };
    }

    // 预采样带 trace: true 的轨迹点
    const traceIds = compiled.filter((o) => o.trace).map((o) => o.id);
    const traceCache = new Map();
    if (traceIds.length && sliderMax > sliderMin) {
      const steps = 110;
      for (const id of traceIds) traceCache.set(id, []);
      for (let i = 0; i <= steps; i++) {
        const v = sliderMin + ((sliderMax - sliderMin) * i) / steps;
        const { state } = evalScene(v);
        for (const id of traceIds) {
          const pt = state.get(id)?.pt;
          traceCache.get(id).push(pt && Number.isFinite(pt.x) && Number.isFinite(pt.y) ? { v, x: pt.x, y: pt.y } : null);
        }
      }
    }

    function formatReadout(tplStr, state, env) {
      return String(tplStr).replace(/\{\{([^}]+)\}\}/g, (_, exprRaw) => {
        const expr = exprRaw.trim();
        if (Object.prototype.hasOwnProperty.call(env, expr)) return Number(env[expr]).toFixed(2);
        const cntMatch = expr.match(/^([a-zA-Z0-9_]+)\.count$/);
        if (cntMatch) {
          const it = state.get(cntMatch[1]);
          return String(it?.points?.length ?? 0);
        }
        const distMatch = expr.match(/^dist\(\s*([^,]+)\s*,\s*([^)]+)\s*\)$/);
        if (distMatch) {
          const d = dist2D(lookupRef(distMatch[1].trim(), state), lookupRef(distMatch[2].trim(), state));
          return Number.isFinite(d) ? d.toFixed(2) : '—';
        }
        const areaMatch = expr.match(/^area\(([^)]+)\)$/);
        if (areaMatch) {
          const refs = areaMatch[1].split(',').map((s) => lookupRef(s.trim(), state)).filter(Boolean);
          const a = polygonArea(refs);
          return refs.length >= 3 && Number.isFinite(a) ? a.toFixed(2) : '—';
        }
        const slopeMatch = expr.match(/^([a-zA-Z0-9_]+)\.slope$/);
        if (slopeMatch) {
          const it = state.get(slopeMatch[1]);
          return Number.isFinite(it?.slope) ? it.slope.toFixed(2) : '—';
        }
        const ptCoord = expr.match(/^([a-zA-Z0-9_[\]]+)\.(x|y)$/);
        if (ptCoord) {
          const pt = lookupRef(ptCoord[1], state);
          return pt && Number.isFinite(pt[ptCoord[2]]) ? pt[ptCoord[2]].toFixed(2) : '—';
        }
        return expr;
      });
    }

    function render(val) {
      const { ctx, w, h } = setupCanvas(canvas, params.height || 300);
      const world = makeWorld(w, h, { ...bounds, pad: 28, equalAspect });
      drawAxes(ctx, w, h, world, pal, { xLabel: params.xLabel || 'x', yLabel: params.yLabel || 'y', gridStep: params.gridStep ?? 1 });

      const { state, env } = evalScene(val);

      // 1. 先绘制多边形填充（最底层）
      for (const obj of compiled) {
        if (obj.kind !== 'polygon') continue;
        const item = state.get(obj.id);
        if (!item?.points || item.points.length < 3) continue;
        ctx.save();
        ctx.beginPath();
        item.points.forEach((p, idx) => {
          const px = world.toX(p.x), py = world.toY(p.y);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        ctx.fillStyle = obj.fill || pal.tint;
        ctx.fill();
        ctx.strokeStyle = resolveColor(obj.color, pal, pal.pine);
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.restore();
      }

      // 2. 绘制圆锥曲线、显函数与参数曲线
      for (const obj of compiled) {
        const item = state.get(obj.id);
        if (!item) continue;
        if (obj.kind === 'conic') {
          drawConic(ctx, world, item.conic, resolveColor(obj.color, pal, pal.c1), obj.lineWidth || 2.2);
          if (obj.label) {
            const c = item.conic;
            const lx = world.toX((c.cx || 0) + (c.a || c.r || 2) * 0.72);
            const ly = world.toY((c.cy || 0) + (c.b || c.r || 2) * 0.78) - 8;
            drawText(ctx, obj.label, lx, ly, { color: resolveColor(obj.color, pal, pal.c1), font: '600 12px system-ui, sans-serif' });
          }
        } else if (obj.kind === 'func') {
          ctx.save();
          ctx.strokeStyle = resolveColor(obj.color, pal, pal.c1);
          ctx.lineWidth = obj.lineWidth || 2.2;
          if (obj.dashed) ctx.setLineDash([5, 4]);
          ctx.beginPath();
          let pen = false;
          const samples = 260;
          for (let i = 0; i <= samples; i++) {
            const x = bounds.xmin + ((bounds.xmax - bounds.xmin) * i) / samples;
            const y = item.fn(x);
            if (!Number.isFinite(y) || y < bounds.ymin - 10 || y > bounds.ymax + 10) {
              pen = false;
              continue;
            }
            const px = world.toX(x), py = world.toY(y);
            if (!pen) { ctx.moveTo(px, py); pen = true; }
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
          ctx.restore();
        } else if (obj.kind === 'param_curve') {
          ctx.save();
          ctx.strokeStyle = resolveColor(obj.color, pal, pal.c1);
          ctx.lineWidth = obj.lineWidth || 2;
          if (obj.dashed) ctx.setLineDash([5, 4]);
          ctx.beginPath();
          let pen = false;
          for (let i = 0; i <= 160; i++) {
            const u = item.umin + ((item.umax - item.umin) * i) / 160;
            const pt = item.fn(u);
            if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) { pen = false; continue; }
            const px = world.toX(pt.x), py = world.toY(pt.y);
            if (!pen) { ctx.moveTo(px, py); pen = true; }
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
          ctx.restore();
        }
      }

      // 3. 绘制轨迹留痕（完整虚线轨 + 已走实线高亮轨）
      for (const id of traceIds) {
        const samples = traceCache.get(id) || [];
        const obj = compiled.find((o) => o.id === id);
        const col = resolveColor(obj?.traceColor || obj?.color, pal, pal.c3);
        // 完整淡虚线轨迹
        ctx.save();
        ctx.strokeStyle = 'rgba(166, 82, 51, 0.34)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        let pen = false;
        for (const s of samples) {
          if (!s) { pen = false; continue; }
          const px = world.toX(s.x), py = world.toY(s.y);
          if (!pen) { ctx.moveTo(px, py); pen = true; }
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
        // 已滑过段实线高亮
        ctx.setLineDash([]);
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        pen = false;
        for (const s of samples) {
          if (!s || s.v > val + 1e-6) { pen = false; continue; }
          const px = world.toX(s.x), py = world.toY(s.y);
          if (!pen) { ctx.moveTo(px, py); pen = true; }
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.restore();
      }

      // 4. 绘制直线、线段、切线
      for (const obj of compiled) {
        const item = state.get(obj.id);
        if (!item || item.kind !== 'line' || !item.p0 || !item.dir) continue;
        let seg = null;
        if (item.mode === 'segment' && item.p1) {
          seg = [item.p0, item.p1];
        } else if (item.mode === 'ray' && item.p1) {
          const far = { x: item.p0.x + item.dir.x * 20, y: item.p0.y + item.dir.y * 20 };
          seg = [item.p0, far];
        } else {
          seg = clipInfiniteLineToBox(item.p0, item.dir, {
            xmin: bounds.xmin - 1, xmax: bounds.xmax + 1,
            ymin: bounds.ymin - 1, ymax: bounds.ymax + 1,
          });
        }
        if (!seg) continue;
        const col = resolveColor(obj.color, pal, obj.kind === 'tangent_line' ? pal.c3 : pal.c2);
        ctx.save();
        ctx.strokeStyle = col;
        ctx.lineWidth = obj.lineWidth || 2;
        if (obj.dashed) ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(world.toX(seg[0].x), world.toY(seg[0].y));
        ctx.lineTo(world.toX(seg[1].x), world.toY(seg[1].y));
        ctx.stroke();
        ctx.restore();
      }

      // 5. 绘制夹角弧
      for (const obj of compiled) {
        const item = state.get(obj.id);
        if (!item || item.kind !== 'angle_arc' || !item.a || !item.v || !item.b) continue;
        const vx = world.toX(item.v.x), vy = world.toY(item.v.y);
        const a1 = Math.atan2(world.toY(item.a.y) - vy, world.toX(item.a.x) - vx);
        const a2 = Math.atan2(world.toY(item.b.y) - vy, world.toX(item.b.x) - vx);
        let diff = a2 - a1;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const rPx = 22;
        ctx.save();
        ctx.strokeStyle = pal.crit;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(vx, vy, rPx, a1, a1 + diff, diff < 0);
        ctx.stroke();
        const mid = a1 + diff * 0.5;
        const deg = Math.abs((diff * 180) / Math.PI).toFixed(0);
        drawText(ctx, obj.label || `${deg}°`, vx + Math.cos(mid) * (rPx + 12), vy + Math.sin(mid) * (rPx + 12), {
          color: pal.crit, align: 'center', baseline: 'middle', font: '600 11px system-ui, sans-serif',
        });
        ctx.restore();
      }

      // 6. 绘制交点与点（最顶层）
      for (const obj of compiled) {
        const item = state.get(obj.id);
        if (!item) continue;
        if (item.kind === 'intersections') {
          const col = item.tangent && obj.highlightTangent ? pal.crit : resolveColor(obj.color, pal, pal.c3);
          item.points.forEach((pt, idx) => {
            const px = world.toX(pt.x), py = world.toY(pt.y);
            drawDot(ctx, px, py, item.tangent ? 6 : 4.8, col, '#FFFFFF');
            const lbl = (obj.labels && obj.labels[idx]) || (item.tangent ? '切点' : `I${idx + 1}`);
            drawText(ctx, lbl, px + 8, py - 8, { color: col, font: '700 12px system-ui, sans-serif' });
          });
        } else if (item.kind === 'point' && item.pt && Number.isFinite(item.pt.x) && Number.isFinite(item.pt.y)) {
          const px = world.toX(item.pt.x), py = world.toY(item.pt.y);
          const col = resolveColor(obj.color, pal, obj.trace ? pal.c3 : pal.pine);
          drawDot(ctx, px, py, obj.trace ? 5.5 : 4.5, col, '#FFFFFF');
          if (obj.label) {
            drawText(ctx, obj.label, px + 8, py - 8, { color: col, font: '700 12px system-ui, sans-serif' });
          }
        }
      }

      // 7. 实时读数卡片
      if (readouts.length) {
        const lines = readouts.map((r) => formatReadout(r, state, env));
        drawReadoutBox(ctx, 12, 12, lines, pal);
      }
    }

    function describe(val) {
      if (!readouts.length) return '';
      const { state, env } = evalScene(val);
      return readouts.map((r) => formatReadout(r, state, env)).join(' ｜ ');
    }

    return { render, describe };
  },
};
