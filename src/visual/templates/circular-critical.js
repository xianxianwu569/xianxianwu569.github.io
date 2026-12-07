/**
 * 模板 5：斜面与圆周运动临界（circular_critical）
 * 支持 mode: "rope"（轻绳最高点临界 √gR）/ "rod"（轻杆）/ "track"（竖直圆轨道）/ "incline"（斜面临界下滑）
 */
import { setupCanvas, drawArrow, drawText, drawDot } from './kit.js';

export default {
  id: 'circular_critical',
  name: '斜面与圆周运动临界',
  defaultDomain: 'mechanics',
  create(canvas, params = {}, pal) {
    const mode = params.mode || 'rope';
    const R = params.R ?? 1;
    const m = params.m ?? 1;
    const g = params.g ?? 10;
    const vCrit = Math.sqrt(g * R); // 最高点轻绳/轨道临界速度
    const vBottomCrit = Math.sqrt(5 * g * R);

    return {
      keyframes() {
        if (mode === 'incline') return [15, 30, 45];
        return [+(vCrit * 0.7).toFixed(2), +vCrit.toFixed(2), +(vCrit * 1.45).toFixed(2)];
      },
      render(val) {
        const { ctx, w, h } = setupCanvas(canvas, 280);
        if (mode === 'incline') {
          const deg = Math.max(5, Math.min(60, Number(val) || 30));
          const mu = params.mu ?? 0.58;
          const th = (deg * Math.PI) / 180;
          const baseLen = Math.min(w - 110, 240);
          const x0 = w * 0.5 - baseLen * 0.45;
          const y0 = h - 46;
          const x1 = x0 + baseLen;
          const y1 = y0 - baseLen * Math.tan(th);

          ctx.save();
          ctx.fillStyle = '#EFECE3';
          ctx.strokeStyle = pal.aux;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x0, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, Math.max(36, y1)); ctx.closePath();
          ctx.fill(); ctx.stroke();
          ctx.restore();

          // 物块居中在斜面上
          const mx = (x0 + x1) / 2;
          const my = (y0 + Math.max(36, y1)) / 2;
          const slip = Math.tan(th) > mu + 1e-3;
          ctx.save();
          ctx.translate(mx, my);
          ctx.rotate(-th);
          ctx.fillStyle = slip ? '#F6E5DE' : '#EAF4F0';
          ctx.strokeStyle = slip ? pal.c1 : pal.pine;
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.roundRect(-18, -24, 36, 24, 4); ctx.fill(); ctx.stroke();
          ctx.restore();

          drawArrow(ctx, mx, my - 10, mx, my + 42, pal.c1, 2, 7);
          drawText(ctx, 'mg', mx + 6, my + 38, { color: pal.c1 });
          drawText(ctx, `倾角 θ = ${deg.toFixed(1)}°，tanθ = ${Math.tan(th).toFixed(2)}，μ = ${mu}`, 16, 24, { color: pal.ink });
          drawText(ctx, slip ? '状态：tanθ > μ，物块加速下滑' : '状态：tanθ ≤ μ，静摩擦力平衡静止', 16, 44, {
            color: slip ? pal.c1 : pal.pine,
          });
          return;
        }

        // 圆周运动（滑块代表最高点速率 vTop）
        const vTop = Math.max(0, Number(val) || vCrit);
        const cx = w * 0.42;
        const cy = h * 0.52;
        const rad = Math.min(w, h) * 0.34;

        // 圆轨道虚线
        ctx.save();
        ctx.strokeStyle = pal.aux;
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();

        const topX = cx;
        const topY = cy - rad;
        const canPass = mode === 'rod' ? vTop >= 0 : vTop >= vCrit - 0.04;
        const atCrit = Math.abs(vTop - vCrit) <= 0.08;

        // 轻绳或轻杆
        ctx.save();
        ctx.strokeStyle = !canPass ? '#C94A4A' : pal.c2;
        ctx.lineWidth = mode === 'rod' ? 3.5 : 1.8;
        if (!canPass) ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(topX, topY); ctx.stroke();
        ctx.restore();

        drawDot(ctx, cx, cy, 4, pal.ink, '#fff');
        drawText(ctx, 'O', cx + 8, cy + 4, { color: pal.ink2 });

        // 小球
        drawDot(ctx, topX, topY, 9, atCrit ? pal.crit : canPass ? pal.pine : '#C94A4A', '#fff');

        // 最高点速度箭头
        if (vTop > 0.1) {
          drawArrow(ctx, topX, topY, topX + Math.min(78, vTop * 14), topY, pal.pine, 2.2, 8);
          drawText(ctx, `v=${vTop.toFixed(2)} m/s`, topX + Math.min(78, vTop * 14) + 6, topY + 4, { color: pal.pine });
        }

        // 重力 mg 与绳拉力/杆弹力 T
        const mgPx = 38;
        drawArrow(ctx, topX - 10, topY + 8, topX - 10, topY + 8 + mgPx, pal.c1, 2, 7);
        drawText(ctx, 'mg', topX - 34, topY + 34, { color: pal.c1 });

        const Fneed = (m * vTop * vTop) / R;
        const T = Fneed - m * g;
        if (canPass && T > 0.15) {
          const tPx = Math.min(54, (T / (m * g)) * mgPx);
          drawArrow(ctx, topX + 10, topY + 8, topX + 10, topY + 8 + tPx, pal.c2, 2, 7);
          drawText(ctx, `T=${T.toFixed(1)}N`, topX + 18, topY + 12 + tPx, { color: pal.c2 });
        } else if (mode === 'rod' && T < -0.15) {
          const nPx = Math.min(44, (Math.abs(T) / (m * g)) * mgPx);
          drawArrow(ctx, topX + 10, topY - 8, topX + 10, topY - 8 - nPx, pal.c2, 2, 7);
          drawText(ctx, `F支=${Math.abs(T).toFixed(1)}N`, topX + 18, topY - 12 - nPx, { color: pal.c2 });
        }

        // 若 v < vCrit（轻绳松弛抛物线示意）
        if (!canPass) {
          ctx.save();
          ctx.strokeStyle = 'rgba(201,74,74,0.6)';
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(topX, topY);
          ctx.quadraticCurveTo(topX + 42, topY + 10, topX + 64, topY + 72);
          ctx.stroke();
          ctx.restore();
          drawText(ctx, '绳松弛·提前脱离！', topX + 68, topY + 64, { color: '#C94A4A' });
        }

        // 右侧数据读数
        drawText(ctx, `临界 v₀ = √(gR) = ${vCrit.toFixed(2)} m/s`, w - 14, 24, { color: pal.ink2, align: 'right' });
        drawText(ctx, `最低点临界 √(5gR) = ${vBottomCrit.toFixed(2)} m/s`, w - 14, 44, { color: pal.ink2, align: 'right' });
        drawText(ctx, atCrit ? '临界状态：T = 0，重力恰好提供向心力' : canPass ? `安全过最高点：T = ${Math.max(0, T).toFixed(1)} N` : '未达临界速度，无法到达最高点', w - 14, h - 18, {
          color: atCrit ? pal.crit : canPass ? pal.pine : '#C94A4A',
          align: 'right',
        });
      },
      describe(val) {
        if (mode === 'incline') return `斜面倾角 θ = ${Number(val).toFixed(1)}°`;
        const vTop = Number(val) || 0;
        if (Math.abs(vTop - vCrit) <= 0.08) return `v = ${vTop.toFixed(2)} m/s ≈ √(gR) ｜ 临界状态：拉力 T = 0`;
        if (vTop < vCrit) return `v = ${vTop.toFixed(2)} m/s < √(gR) ｜ 向心力不足，绳松弛做斜抛脱离`;
        return `v = ${vTop.toFixed(2)} m/s > √(gR) ｜ 顺利通过最高点，绳拉力 T = ${((m * vTop * vTop) / R - m * g).toFixed(1)} N`;
      },
    };
  },
};
