/**
 * 模板 14：单位圆与三角函数展开联动（trig_unit_circle）
 * 左侧单位圆旋转半径 + 正弦线/余弦线投影，右侧同步展开 y = sin(ωθ + φ) 波形。
 */
import { setupCanvas, drawArrow, drawText, drawDot, drawReadoutBox } from './kit.js';

export default {
  id: 'trig_unit_circle',
  name: '单位圆与三角函数展开',
  defaultDomain: 'math_trig_vec',

  create(canvas, params = {}, pal) {
    const omega = Number(params.omega ?? 1);
    const phiDeg = Number(params.phiDeg ?? 0);
    const fnType = params.fn || 'sin'; // 'sin' | 'cos'

    function render(val) {
      const deg = Number(val);
      const rad = (deg * Math.PI) / 180;
      const arg = omega * rad + (phiDeg * Math.PI) / 180;
      const sinV = Math.sin(arg);
      const cosV = Math.cos(arg);
      const yVal = fnType === 'cos' ? cosV : sinV;

      const { ctx, w, h } = setupCanvas(canvas, 290);
      const rPx = Math.min(72, w * 0.16, h * 0.30);
      const cx = Math.max(rPx + 28, w * 0.24);
      const cy = h * 0.56;

      // ---- 左侧单位圆 ----
      ctx.save();
      drawArrow(ctx, cx - rPx - 18, cy, cx + rPx + 20, cy, pal.axis, 1.1, 6);
      drawArrow(ctx, cx, cy + rPx + 18, cx, cy - rPx - 20, pal.axis, 1.1, 6);

      ctx.strokeStyle = pal.c1;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
      ctx.stroke();

      // 终边点
      const px = cx + rPx * Math.cos(arg);
      const py = cy - rPx * Math.sin(arg);

      // 角度弧
      ctx.strokeStyle = pal.crit;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, cy, 20, 0, -arg, arg > 0);
      ctx.stroke();

      // 余弦线（水平）与正弦线（竖直）
      ctx.strokeStyle = pal.c2;
      ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(px, cy); ctx.stroke();

      ctx.strokeStyle = pal.c3;
      ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(px, cy); ctx.lineTo(px, py); ctx.stroke();

      // 终边半径
      ctx.strokeStyle = pal.ink;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(px, py); ctx.stroke();

      drawDot(ctx, px, py, 5.2, pal.c3, '#FFFFFF');
      drawText(ctx, 'P', px + 7, py - 7, { color: pal.c3, font: '700 12px system-ui, sans-serif' });
      ctx.restore();

      // ---- 右侧三角波形展开 ----
      const gx0 = cx + rPx + 42;
      const gw = Math.max(110, w - gx0 - 20);
      if (gw >= 90) {
        const maxDeg = 360;
        const toGX = (d) => gx0 + (Math.max(0, Math.min(maxDeg, d)) / maxDeg) * gw;
        const toGY = (v) => cy - v * rPx;

        drawArrow(ctx, gx0 - 6, cy, gx0 + gw + 10, cy, pal.axis, 1.1, 6);
        drawArrow(ctx, gx0, cy + rPx + 14, gx0, cy - rPx - 16, pal.axis, 1.1, 6);
        drawText(ctx, 'θ', gx0 + gw + 8, cy + 14, { color: pal.ink2, align: 'right', font: 'italic 11.5px Georgia, serif' });

        // 完整参考波形（淡线）
        ctx.save();
        ctx.strokeStyle = 'rgba(43, 110, 91, 0.25)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let d = 0; d <= maxDeg; d += 3) {
          const a = omega * ((d * Math.PI) / 180) + (phiDeg * Math.PI) / 180;
          const v = fnType === 'cos' ? Math.cos(a) : Math.sin(a);
          const x = toGX(d), y = toGY(v);
          if (d === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // 已展开实线波形
        ctx.strokeStyle = pal.c1;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        const curD = Math.max(0, Math.min(maxDeg, deg));
        for (let d = 0; d <= curD; d += 2) {
          const a = omega * ((d * Math.PI) / 180) + (phiDeg * Math.PI) / 180;
          const v = fnType === 'cos' ? Math.cos(a) : Math.sin(a);
          const x = toGX(d), y = toGY(v);
          if (d === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // 水平连线（仅 sin 模式直连）
        const wx = toGX(curD);
        const wy = toGY(yVal);
        if (fnType === 'sin') {
          ctx.strokeStyle = 'rgba(166, 82, 51, 0.45)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 3]);
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(wx, wy); ctx.stroke();
          ctx.setLineDash([]);
        }
        drawDot(ctx, wx, wy, 5, pal.c3, '#FFFFFF');
        ctx.restore();

        // 关键刻度 π/2, π, 3π/2, 2π
        [['π/2', 90], ['π', 180], ['3π/2', 270], ['2π', 360]].forEach(([lbl, d]) => {
          drawText(ctx, lbl, toGX(d), cy + 14, { color: pal.ink2, align: 'center', font: '500 10.5px Georgia, serif' });
        });
      }

      drawReadoutBox(ctx, 12, 12, [
        `θ = ${deg.toFixed(0)}°`,
        `sin = ${sinV.toFixed(2)} ， cos = ${cosV.toFixed(2)}`,
      ], pal);
    }

    function describe(val) {
      const deg = Number(val);
      const rad = (deg * Math.PI) / 180;
      const arg = omega * rad + (phiDeg * Math.PI) / 180;
      return `θ = ${deg.toFixed(0)}°，sin = ${Math.sin(arg).toFixed(2)}，cos = ${Math.cos(arg).toFixed(2)}`;
    }

    return { render, describe, keyframes: () => [0, 30, 90, 180, 270] };
  },
};
