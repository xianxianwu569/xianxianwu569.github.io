/**
 * 模板 9：过定点旋转直线（斜率变化）（slope_pivot_line）
 * 直线过定点 P(px, py) 随斜率 k（或倾角）变化，与椭圆/圆/双曲线/抛物线相交，
 * 自动求解交点 A/B、弦中点 M、临界相切斜率（Δ=0）并实时显示弦长与交点个数。
 */
import { setupCanvas, makeWorld, drawAxes, drawText, drawDot, drawReadoutBox, drawConic } from './kit.js';
import { intersectLineConic, clipInfiniteLineToBox, dist2D, midpoint2D } from '../math-kernel.js';

export default {
  id: 'slope_pivot_line',
  name: '过定点旋转直线（斜率变化）',
  defaultDomain: 'math_conic',

  create(canvas, params = {}, pal) {
    const conic = params.conic || { kind: 'ellipse', a: 3, b: 2 };
    const pivot = params.pivot || { x: 0, y: 1, label: 'P(0, 1)' };
    const mode = params.mode || 'slope'; // 'slope' | 'angle'
    const showMidpoint = params.showMidpoint !== false;
    const showTangentGuides = params.showTangentGuides !== false;

    const span = Math.max(conic.a || 3, conic.b || 2, conic.r || 2, Math.abs(pivot.x) + 1.5, Math.abs(pivot.y) + 1.5) + 1.6;
    const bounds = params.bounds || { xmin: -span, xmax: span, ymin: -span * 0.72, ymax: span * 0.72 };

    // 计算过定点与椭圆/圆的两条切线斜率（当定点在外部时用于虚线参考与临界定格）
    function computeTangentSlopes() {
      if (conic.kind === 'ellipse' || conic.kind === 'circle') {
        const a = conic.kind === 'circle' ? (conic.r || 2) : (conic.a || 3);
        const b = conic.kind === 'circle' ? (conic.r || 2) : (conic.b || 2);
        const x0 = pivot.x - (conic.cx || 0);
        const y0 = pivot.y - (conic.cy || 0);
        // (x0^2 - a^2) k^2 - 2 x0 y0 k + (y0^2 - b^2) = 0
        const A = x0 * x0 - a * a;
        const B = -2 * x0 * y0;
        const C = y0 * y0 - b * b;
        const disc = B * B - 4 * A * C;
        if (Math.abs(A) < 1e-6) {
          return Math.abs(B) > 1e-6 ? [Number((-C / B).toFixed(2))] : [];
        }
        if (disc > 1e-6) {
          const sq = Math.sqrt(disc);
          return [Number(((-B - sq) / (2 * A)).toFixed(2)), Number(((-B + sq) / (2 * A)).toFixed(2))].sort((u, v) => u - v);
        }
      }
      return [];
    }

    const tangentKs = computeTangentSlopes();

    function evalAt(val) {
      const k = mode === 'angle' ? Math.tan((val * Math.PI) / 180) : Number(val);
      const dir = mode === 'angle'
        ? { x: Math.cos((val * Math.PI) / 180), y: Math.sin((val * Math.PI) / 180) }
        : { x: 1, y: k };
      const inter = intersectLineConic(pivot, dir, conic);
      const mid = inter.points.length === 2 ? midpoint2D(inter.points[0], inter.points[1]) : null;
      const chord = inter.points.length === 2 ? dist2D(inter.points[0], inter.points[1]) : 0;
      return { k, dir, inter, mid, chord };
    }

    function render(val) {
      const { ctx, w, h } = setupCanvas(canvas, 300);
      const world = makeWorld(w, h, { ...bounds, pad: 28, equalAspect: true });
      drawAxes(ctx, w, h, world, pal, { gridStep: 1 });

      // 1. 主圆锥曲线
      drawConic(ctx, world, conic, pal.c1, 2.3);

      // 2. 切线临界参考虚线（定点在外部时）
      if (showTangentGuides && tangentKs.length) {
        ctx.save();
        ctx.strokeStyle = 'rgba(200, 138, 43, 0.36)';
        ctx.lineWidth = 1.3;
        ctx.setLineDash([5, 4]);
        for (const tk of tangentKs) {
          const seg = clipInfiniteLineToBox(pivot, { x: 1, y: tk }, bounds);
          if (!seg) continue;
          ctx.beginPath();
          ctx.moveTo(world.toX(seg[0].x), world.toY(seg[0].y));
          ctx.lineTo(world.toX(seg[1].x), world.toY(seg[1].y));
          ctx.stroke();
        }
        ctx.restore();
      }

      // 3. 当前动直线
      const { k, dir, inter, mid, chord } = evalAt(val);
      const seg = clipInfiniteLineToBox(pivot, dir, {
        xmin: bounds.xmin - 1, xmax: bounds.xmax + 1,
        ymin: bounds.ymin - 1, ymax: bounds.ymax + 1,
      });
      if (seg) {
        ctx.save();
        ctx.strokeStyle = inter.tangent ? pal.crit : pal.c2;
        ctx.lineWidth = inter.tangent ? 2.5 : 2.1;
        ctx.beginPath();
        ctx.moveTo(world.toX(seg[0].x), world.toY(seg[0].y));
        ctx.lineTo(world.toX(seg[1].x), world.toY(seg[1].y));
        ctx.stroke();
        ctx.restore();
      }

      // 4. 弦高亮与中点
      if (inter.points.length === 2) {
        const [A, B] = inter.points;
        ctx.save();
        ctx.strokeStyle = pal.c3;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(world.toX(A.x), world.toY(A.y));
        ctx.lineTo(world.toX(B.x), world.toY(B.y));
        ctx.stroke();
        ctx.restore();

        inter.points.forEach((pt, idx) => {
          const px = world.toX(pt.x), py = world.toY(pt.y);
          drawDot(ctx, px, py, 5, pal.c3, '#FFFFFF');
          drawText(ctx, idx === 0 ? 'A' : 'B', px + 8, py - 8, { color: pal.c3, font: '700 12px system-ui, sans-serif' });
        });

        if (showMidpoint && mid) {
          const mx = world.toX(mid.x), my = world.toY(mid.y);
          drawDot(ctx, mx, my, 4.5, pal.crit, '#FFFFFF');
          drawText(ctx, 'M', mx + 7, my + 13, { color: pal.crit, font: '700 11.5px system-ui, sans-serif' });
        }
      } else if (inter.points.length === 1) {
        const pt = inter.points[0];
        const px = world.toX(pt.x), py = world.toY(pt.y);
        drawDot(ctx, px, py, 6, pal.crit, '#FFFFFF');
        drawText(ctx, inter.tangent ? '切点 T (Δ=0)' : '唯一交点', px + 9, py - 8, { color: pal.crit, font: '700 12px system-ui, sans-serif' });
      }

      // 5. 定点 P
      const ppx = world.toX(pivot.x), ppy = world.toY(pivot.y);
      drawDot(ctx, ppx, ppy, 5.5, pal.pine, '#FFFFFF');
      drawText(ctx, pivot.label || `P(${pivot.x},${pivot.y})`, ppx + 9, ppy - 8, { color: pal.pine, font: '700 12px system-ui, sans-serif' });

      // 6. 读数卡
      const kStr = Number.isFinite(k) && Math.abs(k) < 50 ? k.toFixed(2) : '∞（竖直）';
      const lines = [
        mode === 'angle' ? `倾角 α = ${Number(val).toFixed(0)}°，斜率 k = ${kStr}` : `斜率 k = ${kStr}`,
        inter.tangent ? '位置：临界相切（Δ = 0，1 个切点）' : `交点数：${inter.points.length} 个${inter.points.length === 2 ? `，弦长 |AB| = ${chord.toFixed(2)}` : ''}`,
      ];
      drawReadoutBox(ctx, 12, 12, lines, pal);
    }

    function describe(val) {
      const { k, inter, chord } = evalAt(val);
      const kStr = Number.isFinite(k) && Math.abs(k) < 50 ? k.toFixed(2) : '∞';
      if (inter.tangent) return `斜率 k = ${kStr}，恰与曲线临界相切（Δ = 0）`;
      if (inter.points.length === 2) return `斜率 k = ${kStr}，两交点弦长 |AB| = ${chord.toFixed(2)}`;
      return `斜率 k = ${kStr}，当前交点数：${inter.points.length}`;
    }

    return { render, describe, keyframes: () => (tangentKs.length ? [...tangentKs, 0] : [-1, 0, 1]) };
  },
};
