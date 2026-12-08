/**
 * 模板 2：动圆 / 椭圆随参数形变（param_curve_morph）
 * 使用安全数学表达式引擎（零 eval），支持 circle / ellipse / function
 */
import { safeCompile, autoScaleBounds, niceStep } from '../math-kernel.js';
import { setupCanvas, makeWorld, drawAxes, drawText, drawDot } from './kit.js';

export default {
  id: 'param_curve_morph',
  name: '动圆 / 椭圆随参数形变',
  defaultDomain: 'math_visual',
  create(canvas, params = {}, pal) {
    const family = params.family || 'circle';
    const expr = params.expr || { cx: 't', cy: '0', r: 'sqrt(max(0.04, 4 - 0.5*t*t))' };
    // 参数化表达式主变量是 t，不能改绑；safeCompile 兼容 AI 给出的 LaTeX 写法
    const opt = { defaultVar: null };
    const cxFn = safeCompile(expr.cx ?? 't', 0, opt);
    const cyFn = safeCompile(expr.cy ?? '0', 0, opt);
    const rFn = safeCompile(expr.r ?? '1.5', 0, opt);
    const aFn = safeCompile(expr.a ?? '2.5', 0, opt);
    const bFn = safeCompile(expr.b ?? '1.5', 0, opt);
    const yFn = expr.y ? safeCompile(expr.y, 0, opt) : null;
    const fixedLineX = params.fixed?.lineX ?? 2;

    // 函数族：纵轴按数据自动缩放（先采样过滤无效点），否则小值域函数会缩成一条平线
    let funcBounds = null;
    if (family === 'function' && yFn) {
      const t0 = 0;
      const scaled = autoScaleBounds((x) => yFn({ x, t: t0 }), -4.5, 4.5);
      if (scaled) {
        funcBounds = { xmin: -4.5, xmax: 4.5, ymin: scaled.ymin, ymax: scaled.ymax };
      }
    }

    return {
      keyframes() {
        return params.keyframes || [-2, 0, 1.41, 2];
      },
      render(tVal) {
        const t = Number(tVal) || 0;
        const { ctx, w, h } = setupCanvas(canvas, 280);
        const world = makeWorld(w, h, funcBounds
          ? { ...funcBounds, pad: 26, equalAspect: false }
          : { xmin: -4.5, xmax: 4.5, ymin: -3, ymax: 3 });
        drawAxes(ctx, w, h, world, pal, {
          gridStep: funcBounds ? niceStep(funcBounds.ymax - funcBounds.ymin) : 1,
        });

        // 参考定直线 x = fixedLineX
        if (Number.isFinite(fixedLineX)) {
          ctx.save();
          ctx.strokeStyle = pal.aux;
          ctx.setLineDash([5, 5]);
          ctx.lineWidth = 1.4;
          const lx = world.toX(fixedLineX);
          ctx.beginPath(); ctx.moveTo(lx, 12); ctx.lineTo(lx, h - 12); ctx.stroke();
          ctx.restore();
          drawText(ctx, `x = ${fixedLineX}`, world.toX(fixedLineX) + 6, 24, { color: pal.ink2 });
        }

        const env = { t };
        if (family === 'circle') {
          const cx = cxFn(env);
          const cy = cyFn(env);
          const r = Math.max(0.05, rFn(env));
          ctx.save();
          ctx.beginPath();
          ctx.arc(world.toX(cx), world.toY(cy), r * world.sx, 0, Math.PI * 2);
          ctx.fillStyle = pal.tint;
          ctx.fill();
          ctx.strokeStyle = pal.c1;
          ctx.lineWidth = 2.2;
          ctx.stroke();
          ctx.restore();

          drawDot(ctx, world.toX(cx), world.toY(cy), 4.5, pal.c3, '#fff');
          drawText(ctx, `C(${cx.toFixed(2)}, ${cy.toFixed(2)})`, world.toX(cx) + 7, world.toY(cy) - 8, { color: pal.c3 });

          // 与定直线交点
          const dx = Math.abs(fixedLineX - cx);
          if (dx <= r + 0.03) {
            const dy = Math.sqrt(Math.max(0, r * r - dx * dx));
            if (dy < 0.08) {
              drawDot(ctx, world.toX(fixedLineX), world.toY(cy), 6, pal.crit, '#fff');
            } else {
              drawDot(ctx, world.toX(fixedLineX), world.toY(cy + dy), 5, pal.pine, '#fff');
              drawDot(ctx, world.toX(fixedLineX), world.toY(cy - dy), 5, pal.pine, '#fff');
            }
          }
          drawText(ctx, `r(t) = ${r.toFixed(2)}`, w - 14, 22, { color: pal.c1, align: 'right' });
        } else if (family === 'ellipse') {
          const cx = cxFn(env);
          const cy = cyFn(env);
          const a = Math.max(0.1, aFn(env));
          const b = Math.max(0.1, bFn(env));
          ctx.save();
          ctx.beginPath();
          ctx.ellipse(world.toX(cx), world.toY(cy), a * world.sx, b * world.sy, 0, 0, Math.PI * 2);
          ctx.fillStyle = pal.tint;
          ctx.fill();
          ctx.strokeStyle = pal.c2;
          ctx.lineWidth = 2.2;
          ctx.stroke();
          ctx.restore();
          drawText(ctx, `a = ${a.toFixed(2)}, b = ${b.toFixed(2)}`, w - 14, 22, { color: pal.c2, align: 'right' });
        } else if (yFn) {
          ctx.save();
          ctx.strokeStyle = pal.c1;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          let started = false;
          for (let i = -90; i <= 90; i++) {
            const x = (i / 90) * 4.5;
            const y = yFn({ x, t });
            if (!Number.isFinite(y) || Math.abs(y) > 8) {
              started = false;
              continue;
            }
            if (!started) { ctx.moveTo(world.toX(x), world.toY(y)); started = true; }
            else ctx.lineTo(world.toX(x), world.toY(y));
          }
          ctx.stroke();
          ctx.restore();
        }
      },
      describe(tVal) {
        const t = Number(tVal) || 0;
        if (family === 'circle') {
          const cx = cxFn({ t });
          const r = Math.max(0, rFn({ t }));
          const d = Math.abs(fixedLineX - cx);
          const rel = Math.abs(d - r) < 0.08 ? '恰与定直线相切' : d < r ? '与定直线相交（2 点）' : '与定直线相离';
          return `t = ${t.toFixed(2)} ｜ 圆心 x=${cx.toFixed(2)}, 半径 r=${r.toFixed(2)} ｜ ${rel}`;
        }
        return `参数 t = ${t.toFixed(2)}`;
      },
    };
  },
};
