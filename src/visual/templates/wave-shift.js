/**
 * 模板 6：简谐波 / 函数图像平移（wave_shift）
 * 展示波的传播（右行/左行）+ 标记质点 P 的竖直振动方向（同侧法直观演示）
 */
import { setupCanvas, makeWorld, drawAxes, drawArrow, drawText, drawDot } from './kit.js';

export default {
  id: 'wave_shift',
  name: '简谐波 / 函数图像平移',
  defaultDomain: 'mechanics',
  create(canvas, params = {}, pal) {
    const A = params.A ?? 1.2;
    const lambda = params.lambda ?? 4;
    const v = params.v ?? 2; // 波速
    const dir = params.dir === 'left' ? -1 : 1;
    const pX = params.probeX ?? 1.5;
    const T = lambda / v;

    function waveY(x, t) {
      return A * Math.sin(((2 * Math.PI) / lambda) * (x - dir * v * t));
    }

    function probeVy(x, t) {
      return -dir * v * A * ((2 * Math.PI) / lambda) * Math.cos(((2 * Math.PI) / lambda) * (x - dir * v * t));
    }

    return {
      keyframes() {
        return [0, +(T * 0.25).toFixed(2), +(T * 0.5).toFixed(2), +T.toFixed(2)];
      },
      render(tVal) {
        const t = Number(tVal) || 0;
        const { ctx, w, h } = setupCanvas(canvas, 280);
        const world = makeWorld(w, h, { xmin: -0.5, xmax: lambda * 1.8, ymin: -A * 1.65, ymax: A * 1.65, equalAspect: false });
        drawAxes(ctx, w, h, world, pal, { xLabel: 'x / m', yLabel: 'y / cm', gridStep: 1 });

        // t=0 虚线基准波形
        ctx.save();
        ctx.strokeStyle = 'rgba(122,130,138,0.35)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let i = 0; i <= 140; i++) {
          const x = (i / 140) * lambda * 1.75;
          const y = waveY(x, 0);
          if (i === 0) ctx.moveTo(world.toX(x), world.toY(y));
          else ctx.lineTo(world.toX(x), world.toY(y));
        }
        ctx.stroke();
        ctx.restore();

        // 当前 t 波形
        ctx.save();
        ctx.strokeStyle = pal.c2;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (let i = 0; i <= 160; i++) {
          const x = (i / 160) * lambda * 1.75;
          const y = waveY(x, t);
          if (i === 0) ctx.moveTo(world.toX(x), world.toY(y));
          else ctx.lineTo(world.toX(x), world.toY(y));
        }
        ctx.stroke();
        ctx.restore();

        // 质点 P 及其振动速度箭头
        const py = waveY(pX, t);
        const vy = probeVy(pX, t);
        const pxScreen = world.toX(pX);
        const pyScreen = world.toY(py);

        ctx.save();
        ctx.strokeStyle = 'rgba(166,82,51,0.3)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(pxScreen, world.toY(-A)); ctx.lineTo(pxScreen, world.toY(A)); ctx.stroke();
        ctx.restore();

        if (Math.abs(vy) > 0.15) {
          const arrowLen = Math.sign(vy) * Math.min(44, Math.abs(vy) * 10);
          drawArrow(ctx, pxScreen, pyScreen, pxScreen, pyScreen - arrowLen, pal.c1, 2.2, 8);
        }
        drawDot(ctx, pxScreen, pyScreen, 6, pal.c1, '#fff');
        drawText(ctx, '质点 P', pxScreen + 9, pyScreen - 4, { color: pal.c1, font: '700 12px system-ui, sans-serif' });

        // 波传播方向标注
        drawArrow(ctx, w - 110, 24, w - (dir > 0 ? 34 : 186), 24, pal.pine, 2, 7);
        drawText(ctx, `波速 v = ${v} m/s（${dir > 0 ? '向右' : '向左'}）`, w - 14, 44, { color: pal.pine, align: 'right' });
        drawText(ctx, `λ = ${lambda} m, T = ${T.toFixed(2)} s`, 42, 24, { color: pal.ink2 });
      },
      describe(tVal) {
        const t = Number(tVal) || 0;
        const py = waveY(pX, t);
        const vy = probeVy(pX, t);
        const motion = Math.abs(vy) < 0.25 ? (py > 0 ? '到达波峰（速度为 0）' : '到达波谷（速度为 0）') : vy > 0 ? '正向上振动' : '正向下振动';
        return `t = ${t.toFixed(2)} s（${(t / T).toFixed(2)}T）｜ 质点 P 位移 y = ${py.toFixed(2)}，${motion}`;
      },
    };
  },
};
