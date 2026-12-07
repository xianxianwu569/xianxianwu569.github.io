/**
 * 模板 10：导数与动态切线（derivative_tangent）
 * 切点 (x0, f(x0)) 沿原函数曲线滑动，实时绘制切线与切线斜率 k = f'(x0)，
 * 右上角同步展示迷你导函数 y = f'(x) 图像（正负区间着色 + 极值零点联动）。
 */
import { setupCanvas, makeWorld, drawAxes, drawText, drawDot, drawReadoutBox } from './kit.js';
import { safeCompile, numDeriv, findRoots } from '../math-kernel.js';

export default {
  id: 'derivative_tangent',
  name: '导数与动态切线',
  defaultDomain: 'math_func',

  create(canvas, params = {}, pal) {
    const fnExpr = params.expr || '0.25*x^3 - 1.5*x + 0.5';
    const fnRaw = safeCompile(fnExpr, NaN);
    const fn = (x) => fnRaw({ x });
    const dfn = (x) => numDeriv(fn, x);
    const bounds = params.bounds || { xmin: -4, xmax: 4, ymin: -4, ymax: 4 };
    const showDerivInset = params.showDerivInset !== false;
    const label = params.label || `f(x) = ${fnExpr}`;

    const extremaXs = findRoots(dfn, bounds.xmin + 0.1, bounds.xmax - 0.1, 180)
      .filter((x) => Number.isFinite(fn(x)))
      .slice(0, 4);

    function render(val) {
      const x0 = Number(val);
      const y0 = fn(x0);
      const k = dfn(x0);

      const { ctx, w, h } = setupCanvas(canvas, 300);
      const world = makeWorld(w, h, { ...bounds, pad: 28, equalAspect: false });
      drawAxes(ctx, w, h, world, pal, { gridStep: 1 });

      // 1. 原函数曲线
      ctx.save();
      ctx.strokeStyle = pal.c1;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      let pen = false;
      for (let i = 0; i <= 260; i++) {
        const x = bounds.xmin + ((bounds.xmax - bounds.xmin) * i) / 260;
        const y = fn(x);
        if (!Number.isFinite(y) || y < bounds.ymin - 6 || y > bounds.ymax + 6) { pen = false; continue; }
        const px = world.toX(x), py = world.toY(y);
        if (!pen) { ctx.moveTo(px, py); pen = true; }
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();

      // 2. 极值点虚线标记
      for (const ex of extremaXs) {
        const ey = fn(ex);
        if (ey < bounds.ymin || ey > bounds.ymax) continue;
        drawDot(ctx, world.toX(ex), world.toY(ey), 3.6, pal.crit, '#FFFFFF');
      }

      // 3. 动态切线与斜率三角形
      if (Number.isFinite(y0) && Number.isFinite(k)) {
        const isExt = Math.abs(k) < 0.08;
        const tanCol = isExt ? pal.crit : pal.c3;
        const dxSpan = (bounds.xmax - bounds.xmin) * 0.28;
        const x1 = x0 - dxSpan, y1 = y0 - k * dxSpan;
        const x2 = x0 + dxSpan, y2 = y0 + k * dxSpan;

        ctx.save();
        ctx.strokeStyle = tanCol;
        ctx.lineWidth = isExt ? 2.5 : 2.1;
        ctx.beginPath();
        ctx.moveTo(world.toX(x1), world.toY(y1));
        ctx.lineTo(world.toX(x2), world.toY(y2));
        ctx.stroke();

        // 切点垂线投影
        ctx.strokeStyle = 'rgba(122, 130, 138, 0.45)';
        ctx.lineWidth = 1.1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(world.toX(x0), world.toY(0));
        ctx.lineTo(world.toX(x0), world.toY(y0));
        ctx.stroke();
        ctx.restore();

        drawDot(ctx, world.toX(x0), world.toY(y0), 5.5, tanCol, '#FFFFFF');
        drawText(ctx, isExt ? `极值点 (${x0.toFixed(2)}, ${y0.toFixed(2)})` : `P(${x0.toFixed(2)}, ${y0.toFixed(2)})`, world.toX(x0) + 8, world.toY(y0) - 9, {
          color: tanCol, font: '700 11.5px system-ui, sans-serif',
        });
      }

      // 4. 右上角同步迷你导函数 f'(x) 图像
      if (showDerivInset && w >= 360) {
        const iw = 148, ih = 86;
        const ix = w - iw - 12, iy = 12;
        ctx.save();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.strokeStyle = '#E8E5DC';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(ix, iy, iw, ih, 8);
        ctx.fill();
        ctx.stroke();

        drawText(ctx, "导函数 f'(x)", ix + 8, iy + 13, { color: pal.ink2, font: '600 10.5px system-ui, sans-serif' });

        // 自动估算 f'(x) 值域
        let dmax = 2;
        const pts = [];
        for (let i = 0; i <= 70; i++) {
          const x = bounds.xmin + ((bounds.xmax - bounds.xmin) * i) / 70;
          const dy = dfn(x);
          if (Number.isFinite(dy)) {
            dmax = Math.max(dmax, Math.min(12, Math.abs(dy)));
            pts.push({ x, dy });
          }
        }
        const toIX = (x) => ix + 10 + ((x - bounds.xmin) / (bounds.xmax - bounds.xmin)) * (iw - 20);
        const toIY = (dy) => iy + ih * 0.56 - (Math.max(-dmax, Math.min(dmax, dy)) / (dmax * 1.15)) * (ih * 0.34);
        const zeroY = toIY(0);

        // x 轴
        ctx.strokeStyle = pal.axis;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(ix + 8, zeroY); ctx.lineTo(ix + iw - 8, zeroY); ctx.stroke();

        // f'(x) 曲线
        ctx.strokeStyle = pal.c2;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const px = toIX(p.x), py = toIY(p.dy);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();

        // 当前 x0 对应导数点
        if (Number.isFinite(k)) {
          const kx = toIX(x0), ky = toIY(k);
          ctx.strokeStyle = 'rgba(200,138,43,0.45)';
          ctx.setLineDash([3, 2]);
          ctx.beginPath(); ctx.moveTo(kx, zeroY); ctx.lineTo(kx, ky); ctx.stroke();
          ctx.setLineDash([]);
          drawDot(ctx, kx, ky, 4, k >= 0 ? pal.pine : pal.c3, '#FFFFFF');
        }
        ctx.restore();
      }

      // 5. 左上角读数卡
      const mono = !Number.isFinite(k) ? '不可导' : Math.abs(k) < 0.08 ? '驻点 / 极值临界 (f\'=0)' : k > 0 ? '单调递增 (f\' > 0)' : '单调递减 (f\' < 0)';
      drawReadoutBox(ctx, 12, 12, [
        label,
        `切点 x₀ = ${x0.toFixed(2)}，切线斜率 f'(x₀) = ${Number.isFinite(k) ? k.toFixed(2) : '—'}`,
        `性态：${mono}`,
      ], pal);
    }

    function describe(val) {
      const x0 = Number(val);
      const k = dfn(x0);
      const tag = Math.abs(k) < 0.08 ? '恰达驻点 f\'(x₀)=0' : k > 0 ? '切线向上倾斜（递增区间）' : '切线向下倾斜（递减区间）';
      return `x₀ = ${x0.toFixed(2)}，f'(x₀) = ${Number.isFinite(k) ? k.toFixed(2) : '—'} · ${tag}`;
    }

    return { render, describe, keyframes: () => extremaXs.map((x) => Number(x.toFixed(2))) };
  },
};
