/**
 * 模板 1：圆锥曲线与直线平移相交（conic_line_intersect）
 * 支持 ellipse / hyperbola / parabola / circle + 直线 y = k*x + m（滑块控制截距 m）
 */
import { setupCanvas, makeWorld, drawAxes, drawText, drawDot } from './kit.js';

export default {
  id: 'conic_line_intersect',
  name: '圆锥曲线与直线平移相交',
  defaultDomain: 'math_visual',
  create(canvas, params = {}, pal) {
    const conic = params.conic || { kind: 'ellipse', a: 3, b: 2, p: 2 };
    const k = params.line?.k ?? 0.6;
    const a = conic.a ?? 3;
    const b = conic.b ?? 2;
    const p = conic.p ?? 2;
    const kind = conic.kind || 'ellipse';

    // 解析临界相切 m 值
    function computeTangents() {
      if (kind === 'ellipse') {
        const mc = Math.sqrt(a * a * k * k + b * b);
        return [+(-mc).toFixed(2), 0, +mc.toFixed(2)];
      }
      if (kind === 'circle') {
        const r = conic.r ?? a;
        const mc = r * Math.sqrt(1 + k * k);
        return [+(-mc).toFixed(2), 0, +mc.toFixed(2)];
      }
      if (kind === 'parabola') {
        // y^2 = 2px 与 y = kx + m 相切：m = p / (2k)
        if (Math.abs(k) < 1e-4) return [0];
        const mc = p / (2 * k);
        return [+(mc - 1).toFixed(2), +mc.toFixed(2), +(mc + 1).toFixed(2)];
      }
      // hyperbola: x^2/a^2 - y^2/b^2 = 1
      const v = a * a * k * k - b * b;
      if (v > 0) {
        const mc = Math.sqrt(v);
        return [+(-mc).toFixed(2), 0, +mc.toFixed(2)];
      }
      return [-2, 0, 2];
    }

    function solveIntersections(m) {
      const pts = [];
      const addQuadratic = (A, B, C) => {
        if (Math.abs(A) < 1e-8) {
          if (Math.abs(B) > 1e-8) {
            const x = -C / B;
            pts.push([x, k * x + m]);
          }
          return;
        }
        const disc = B * B - 4 * A * C;
        if (disc < -1e-4) return;
        if (Math.abs(disc) <= 1e-4) {
          const x = -B / (2 * A);
          pts.push([x, k * x + m]);
        } else {
          const s = Math.sqrt(disc);
          const x1 = (-B - s) / (2 * A);
          const x2 = (-B + s) / (2 * A);
          pts.push([x1, k * x1 + m], [x2, k * x2 + m]);
        }
      };

      if (kind === 'ellipse' || kind === 'circle') {
        const rx = kind === 'circle' ? (conic.r ?? a) : a;
        const ry = kind === 'circle' ? (conic.r ?? a) : b;
        // x^2/rx^2 + (kx+m)^2/ry^2 = 1
        addQuadratic(
          1 / (rx * rx) + (k * k) / (ry * ry),
          (2 * k * m) / (ry * ry),
          (m * m) / (ry * ry) - 1
        );
      } else if (kind === 'parabola') {
        // (kx+m)^2 = 2px
        addQuadratic(k * k, 2 * k * m - 2 * p, m * m);
      } else if (kind === 'hyperbola') {
        // x^2/a^2 - (kx+m)^2/b^2 = 1
        addQuadratic(
          1 / (a * a) - (k * k) / (b * b),
          (-2 * k * m) / (b * b),
          -(m * m) / (b * b) - 1
        );
      }
      return pts;
    }

    return {
      keyframes: computeTangents,
      render(mVal) {
        const m = Number(mVal) || 0;
        const { ctx, w, h } = setupCanvas(canvas, 280);
        const span = Math.max(a, b, 3.2) * 1.55;
        const world = makeWorld(w, h, { xmin: -span, xmax: span, ymin: -span * 0.72, ymax: span * 0.72 });
        drawAxes(ctx, w, h, world, pal, { gridStep: 1 });

        // 绘制圆锥曲线
        ctx.save();
        ctx.strokeStyle = pal.c2;
        ctx.lineWidth = 2.2;
        if (kind === 'ellipse' || kind === 'circle') {
          const rx = kind === 'circle' ? (conic.r ?? a) : a;
          const ry = kind === 'circle' ? (conic.r ?? a) : b;
          ctx.beginPath();
          ctx.ellipse(world.toX(0), world.toY(0), rx * world.sx, ry * world.sy, 0, 0, Math.PI * 2);
          ctx.fillStyle = pal.tint;
          ctx.fill();
          ctx.stroke();
        } else if (kind === 'parabola') {
          ctx.beginPath();
          const ymax = span * 0.75;
          for (let i = -80; i <= 80; i++) {
            const y = (i / 80) * ymax;
            const x = (y * y) / (2 * p);
            if (i === -80) ctx.moveTo(world.toX(x), world.toY(y));
            else ctx.lineTo(world.toX(x), world.toY(y));
          }
          ctx.stroke();
        } else if (kind === 'hyperbola') {
          for (const sign of [-1, 1]) {
            ctx.beginPath();
            for (let i = -60; i <= 60; i++) {
              const t = (i / 60) * 1.5;
              const x = sign * a * Math.cosh(t);
              const y = b * Math.sinh(t);
              if (i === -60) ctx.moveTo(world.toX(x), world.toY(y));
              else ctx.lineTo(world.toX(x), world.toY(y));
            }
            ctx.stroke();
          }
        }
        ctx.restore();

        // 绘制平移直线 y = k*x + m
        ctx.save();
        ctx.strokeStyle = pal.c3;
        ctx.lineWidth = 2;
        const xL = -span * 1.4;
        const xR = span * 1.4;
        ctx.beginPath();
        ctx.moveTo(world.toX(xL), world.toY(k * xL + m));
        ctx.lineTo(world.toX(xR), world.toY(k * xR + m));
        ctx.stroke();
        ctx.restore();

        // 绘制交点
        const pts = solveIntersections(m);
        const isTangent = pts.length === 1;
        pts.forEach((pt, idx) => {
          const px = world.toX(pt[0]);
          const py = world.toY(pt[1]);
          drawDot(ctx, px, py, isTangent ? 6 : 5, isTangent ? pal.crit : pal.pine, '#fff');
          drawText(ctx, isTangent ? '切点 T' : `P${idx + 1}`, px + 8, py - 8, {
            color: isTangent ? pal.crit : pal.ink,
            font: '700 12px system-ui, sans-serif',
          });
        });

        // 右上角方程信息
        const signM = m >= 0 ? `+ ${m.toFixed(2)}` : `- ${Math.abs(m).toFixed(2)}`;
        drawText(ctx, `l: y = ${k}x ${signM}`, w - 14, 22, { color: pal.c3, align: 'right' });
        drawText(ctx, `交点数：${pts.length}${isTangent ? '（临界相切）' : ''}`, w - 14, 40, {
          color: isTangent ? pal.crit : pal.ink2,
          align: 'right',
        });
      },
      describe(mVal) {
        const m = Number(mVal) || 0;
        const pts = solveIntersections(m);
        const state = pts.length === 0 ? '相离（0 个交点）' : pts.length === 1 ? '临界相切（Δ = 0）' : `相交（${pts.length} 个交点）`;
        return `m = ${m.toFixed(2)} ｜ ${state}`;
      },
    };
  },
};
