/**
 * 模板 7：受力动态三角形（force_dynamic_triangle）
 * 恒力 G 竖直向下 + F1 方向固定（倾角 beta）+ F2 旋转（夹角 alpha）闭合平衡三角形
 * 直观展示 F2 ⊥ F1 时 F2 取极小值。
 */
import { setupCanvas, drawArrow, drawText, drawDot } from './kit.js';

export default {
  id: 'force_dynamic_triangle',
  name: '受力动态三角形',
  defaultDomain: 'mechanics',
  create(canvas, params = {}, pal) {
    const G = params.G ?? 10;
    const betaDeg = params.fixedDir ?? 35; // F1 与竖直方向夹角（向左上）
    const beta = (betaDeg * Math.PI) / 180;
    const optAlphaDeg = 90 - betaDeg; // F2 与水平方向夹角为 beta 时 F2 ⊥ F1（这里令 alpha 为 F2 与竖直向上夹角，则 alpha = 90 - beta）

    function solveForces(alphaDeg) {
      // 正弦定理：G / sin(alpha + beta) = F1 / sin(alpha) = F2 / sin(beta)
      // 其中 beta 是 F1 与竖直方向夹角，alpha 是 F2 与竖直方向夹角（一左一右）
      const alpha = (alphaDeg * Math.PI) / 180;
      const denom = Math.sin(alpha + beta);
      if (denom < 0.08) return { F1: NaN, F2: NaN, alpha };
      return {
        F1: (G * Math.sin(alpha)) / denom,
        F2: (G * Math.sin(beta)) / denom,
        alpha,
      };
    }

    return {
      keyframes() {
        return [20, Math.round(90 - betaDeg), 90];
      },
      render(alphaVal) {
        const alphaDeg = Math.max(12, Math.min(115, Number(alphaVal) || 55));
        const { F1, F2, alpha } = solveForces(alphaDeg);
        const { ctx, w, h } = setupCanvas(canvas, 280);

        const scale = 12; // 1 N -> 12 px
        const topX = w * 0.38;
        const topY = 44;
        const gLen = G * scale;
        const botX = topX;
        const botY = topY + gLen;

        // 延长参考虚线：F1 固定方向射线（从顶点出发向左下？注意矢量三角形首尾相接：G 向下 -> F1 向左上 -> F2 向右上回起点）
        // 矢量闭环：O(top) --G(向下)--> A(bot) --F1(向右上/左上)--> B --F2--> O
        const bx = botX + F1 * Math.sin(beta) * scale;
        const by = botY - F1 * Math.cos(beta) * scale;

        // F1 固定方向虚线轨道
        ctx.save();
        ctx.strokeStyle = 'rgba(56,107,140,0.28)';
        ctx.setLineDash([5, 5]);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(botX, botY);
        ctx.lineTo(botX + 260 * Math.sin(beta), botY - 260 * Math.cos(beta));
        ctx.stroke();
        ctx.restore();

        // 垂足虚线（最小 F2 位置）
        const minF1 = G * Math.cos(beta);
        const fx = botX + minF1 * Math.sin(beta) * scale;
        const fy = botY - minF1 * Math.cos(beta) * scale;
        ctx.save();
        ctx.strokeStyle = 'rgba(200,138,43,0.45)';
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.moveTo(topX, topY); ctx.lineTo(fx, fy); ctx.stroke();
        ctx.restore();
        drawDot(ctx, fx, fy, 3.5, pal.crit, '#fff');

        // 1. 恒力 G（向下）
        drawArrow(ctx, topX, topY, botX, botY, pal.ink, 2.6, 9);
        drawText(ctx, `G = ${G} N（恒定）`, topX - 10, (topY + botY) / 2, { color: pal.ink, align: 'right' });

        // 2. F1（方向固定，大小变化）
        if (Number.isFinite(F1)) {
          drawArrow(ctx, botX, botY, bx, by, pal.c2, 2.4, 9);
          drawText(ctx, `F₁ = ${F1.toFixed(1)} N`, (botX + bx) / 2 + 12, (botY + by) / 2 + 14, { color: pal.c2 });

          // 3. F2（旋转矢量）
          const isPerp = Math.abs(alphaDeg + betaDeg - 90) <= 2.5;
          drawArrow(ctx, bx, by, topX, topY, isPerp ? pal.crit : pal.c1, 2.6, 9);
          drawText(ctx, `F₂ = ${F2.toFixed(1)} N${isPerp ? '（最小！）' : ''}`, (bx + topX) / 2 + 8, (by + topY) / 2 - 10, {
            color: isPerp ? pal.crit : pal.c1,
          });
          drawDot(ctx, bx, by, 4.5, pal.pine, '#fff');
        }

        drawText(ctx, `F₁ 与竖直夹角 ${betaDeg}°（固定）`, w - 14, 24, { color: pal.c2, align: 'right' });
        drawText(ctx, `F₂ 与竖直夹角 α = ${alphaDeg.toFixed(0)}°`, w - 14, 44, { color: pal.c1, align: 'right' });
        drawText(ctx, `当 α + ${betaDeg}° = 90°（即 F₂ ⊥ F₁）时，F₂ 最小 = ${(G * Math.sin(beta)).toFixed(1)} N`, w - 14, h - 18, {
          color: pal.ink2,
          align: 'right',
        });
        void alpha;
        void optAlphaDeg;
      },
      describe(alphaVal) {
        const alphaDeg = Number(alphaVal) || 55;
        const { F1, F2 } = solveForces(alphaDeg);
        const sum = alphaDeg + betaDeg;
        const note = Math.abs(sum - 90) <= 2.5 ? 'F₂ ⊥ F₁，F₂ 取得极小值！' : sum < 90 ? 'α 增大中：F₂ 减小，F₁ 持续增大' : '越过垂直位置：F₂ 重新增大，F₁ 继续增大';
        return `α = ${alphaDeg.toFixed(0)}° ｜ F₁ = ${F1.toFixed(1)} N, F₂ = ${F2.toFixed(1)} N ｜ ${note}`;
      },
    };
  },
};
