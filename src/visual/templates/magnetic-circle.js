/**
 * 模板 3：磁场旋转 / 放缩动态圆（magnetic_dynamic_circle）
 * 支持 mode: "rotate"（同速不同发射角 θ）与 "scale"（同向不同速率/半径 r）
 * 严格遵循左手定则：B 垂直纸面向外 + 正电荷 → 圆心在速度顺时针 90° 方向
 */
import { setupCanvas, makeWorld, drawAxes, drawArrow, drawText, drawDot, drawFieldSymbols } from './kit.js';

export default {
  id: 'magnetic_dynamic_circle',
  name: '磁场旋转 / 放缩动态圆',
  defaultDomain: 'em_field',
  create(canvas, params = {}, pal) {
    const mode = params.mode || 'rotate';
    const rBase = params.r ?? 1;
    const Bdir = params.Bdir || 'out';
    const charge = params.charge ?? 1;
    const highlightX = params.highlightX ?? null; // 可选高亮某个落点（如 x = r）
    const showDualAt = params.showDualAt ?? null; // 可选同时淡显互补轨迹（如 D 选项 30° 与 150°）

    // 旋转动态圆（x 轴上方为磁场）
    function getCircle(thetaDeg, r) {
      const th = (thetaDeg * Math.PI) / 180;
      // q > 0 且 B 向外：向心力指向 (sin th, -cos th)
      const sign = (Bdir === 'out' ? 1 : -1) * (charge >= 0 ? 1 : -1);
      const cx = sign * r * Math.sin(th);
      const cy = -sign * r * Math.cos(th);
      // 落回 x 轴位置
      const landX = 2 * cx;
      // 在 y>=0 区域内对应的圆心角（弧度）
      const centralRad = 2 * th;
      const maxY = cy + r;
      return { th, cx, cy, landX, centralRad, maxY, sign };
    }

    function drawTrajectory(ctx, world, thetaDeg, r, { color, lineWidth = 2.4, showGhost = true, dashed = false }) {
      const { th, cx, cy, sign } = getCircle(thetaDeg, r);
      const startAngle = Math.atan2(0 - cy, 0 - cx); // O 点相对圆心的世界极角
      const sweep = 2 * th; // 从 O 顺时针（sign=1）扫过 2*th 落回 x 轴

      if (showGhost) {
        ctx.save();
        ctx.strokeStyle = 'rgba(63, 106, 138, 0.25)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(world.toX(cx), world.toY(cy), r * world.sx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 世界坐标采样绘制磁场内（y >= 0）的实线轨迹弧
      const steps = Math.max(24, Math.round(thetaDeg * 0.9));
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      if (dashed) ctx.setLineDash([6, 4]);
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const phi = startAngle - sign * (sweep * (i / steps));
        const wx = cx + r * Math.cos(phi);
        const wy = cy + r * Math.sin(phi);
        const px = world.toX(wx);
        const py = world.toY(wy);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();

      return { cx, cy, landX: 2 * cx, centralDeg: 2 * thetaDeg };
    }

    return {
      keyframes() {
        return mode === 'rotate' ? [30, 90, 150] : [0.5, 1.0, 1.5];
      },
      render(val) {
        const { ctx, w, h } = setupCanvas(canvas, 290);
        const isRotate = mode === 'rotate';
        const thetaDeg = isRotate ? Math.max(1, Math.min(179, Number(val) || 30)) : (params.fixedTheta ?? 60);
        const r = isRotate ? rBase : Math.max(0.25, Number(val) || 1);

        const world = makeWorld(w, h, {
          xmin: -1.45 * rBase,
          xmax: 2.55 * rBase,
          ymin: -0.95 * rBase,
          ymax: 2.25 * rBase,
          pad: 22,
        });

        // 1. x 轴上方淡磁场底纹与 ⊙ / ⊗ 符号
        const y0 = world.toY(0);
        ctx.save();
        ctx.fillStyle = pal.tint;
        ctx.fillRect(0, 0, w, y0);
        ctx.restore();
        drawFieldSymbols(ctx, { x: 8, y: 6, w: w - 16, h: y0 - 10 }, Bdir, 'rgba(63,106,138,0.34)', 42);
        drawText(ctx, Bdir === 'out' ? 'B（垂直纸面向外）' : 'B（垂直纸面向里）', w - 12, 20, {
          color: pal.c2,
          align: 'right',
          font: '700 12px system-ui, sans-serif',
        });

        // 2. 坐标轴与刻度标记 r, 2r
        drawAxes(ctx, w, h, world, pal, { xLabel: 'x', yLabel: 'y', gridStep: 0 });
        for (const [xv, lbl] of [[rBase, 'r'], [2 * rBase, '2r']]) {
          const px = world.toX(xv);
          ctx.save();
          ctx.strokeStyle = pal.axis;
          ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(px, y0 - 4); ctx.lineTo(px, y0 + 4); ctx.stroke();
          ctx.restore();
          drawText(ctx, lbl, px, y0 + 16, { color: pal.ink2, align: 'center', font: 'italic 12px Georgia, serif' });
        }
        for (const [yv, lbl] of [[rBase, 'r'], [2 * rBase, '2r']]) {
          const py = world.toY(yv);
          const x0 = world.toX(0);
          ctx.save();
          ctx.strokeStyle = pal.axis;
          ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(x0 - 4, py); ctx.lineTo(x0 + 4, py); ctx.stroke();
          ctx.restore();
          drawText(ctx, lbl, x0 - 8, py + 4, { color: pal.ink2, align: 'right', font: 'italic 12px Georgia, serif' });
        }

        // 3. x 轴落点覆盖区间 [0, 2r] 强调线
        if (isRotate) {
          ctx.save();
          ctx.strokeStyle = 'rgba(43, 110, 91, 0.35)';
          ctx.lineWidth = 5;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(world.toX(0), y0);
          ctx.lineTo(world.toX(2 * rBase), y0);
          ctx.stroke();
          ctx.restore();
        }

        // 4. 若是 D 选项（同时展示 30° 与 150° 互补轨迹对比）
        if (showDualAt !== null && isRotate) {
          const comp = 180 - thetaDeg;
          if (Math.abs(comp - thetaDeg) > 3) {
            drawTrajectory(ctx, world, comp, r, {
              color: 'rgba(63, 106, 138, 0.55)',
              lineWidth: 1.8,
              showGhost: false,
              dashed: true,
            });
          }
        }

        // 5. 当前主轨迹
        const info = drawTrajectory(ctx, world, thetaDeg, r, {
          color: pal.c3,
          lineWidth: 2.6,
          showGhost: true,
        });

        // 6. 初速度箭头 v
        const thRad = (thetaDeg * Math.PI) / 180;
        const vLen = Math.min(48, r * world.sx * 0.65);
        drawArrow(
          ctx,
          world.toX(0),
          world.toY(0),
          world.toX(0) + vLen * Math.cos(thRad),
          world.toY(0) - vLen * Math.sin(thRad),
          pal.pine,
          2.2,
          8
        );
        drawText(ctx, 'v', world.toX(0) + (vLen + 8) * Math.cos(thRad), world.toY(0) - (vLen + 8) * Math.sin(thRad), {
          color: pal.pine,
          font: 'italic 700 13px Georgia, serif',
        });

        // 7. 圆心、粒子源 O、落点 P
        const cpx = world.toX(info.cx);
        const cpy = world.toY(info.cy);
        ctx.save();
        ctx.strokeStyle = 'rgba(181,73,58,0.35)';
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(cpx, cpy); ctx.lineTo(world.toX(0), y0);
        ctx.moveTo(cpx, cpy); ctx.lineTo(world.toX(info.landX), y0);
        ctx.stroke();
        ctx.restore();

        drawDot(ctx, cpx, cpy, 3.8, pal.c2, '#fff');
        drawText(ctx, 'C', cpx + 6, cpy + 4, { color: pal.c2, font: 'italic 700 11px Georgia, serif' });
        drawDot(ctx, world.toX(0), y0, 4.5, pal.ink, '#fff');
        drawDot(ctx, world.toX(info.landX), y0, 5.5, pal.c3, '#fff');
        const landPx = world.toX(info.landX);
        const nearOrigin = Math.abs(landPx - world.toX(0)) < 48;
        drawText(
          ctx,
          `落点 x=${(info.landX / rBase).toFixed(2)}r`,
          nearOrigin ? landPx + 10 : landPx,
          nearOrigin ? y0 + 28 : y0 - 10,
          {
            color: pal.c3,
            align: nearOrigin ? 'left' : 'center',
            font: '700 11.5px system-ui, sans-serif',
          }
        );

        if (highlightX !== null) {
          drawDot(ctx, world.toX(highlightX * rBase), y0, 5, pal.crit, '#fff');
        }
      },
      describe(val) {
        if (mode === 'rotate') {
          const th = Math.max(1, Math.min(179, Number(val) || 30));
          const xRatio = 2 * Math.sin((th * Math.PI) / 180);
          const phi = 2 * th;
          const timeFrac = (phi / 360).toFixed(2);
          return `发射角 θ = ${th.toFixed(0)}° ｜ 落点 x = ${xRatio.toFixed(2)}r ｜ 圆心角 2θ = ${phi.toFixed(0)}°（t = ${timeFrac}T）`;
        }
        const r = Number(val) || 1;
        return `轨迹半径 r = ${r.toFixed(2)} ｜ 弦长随 r 等比放缩`;
      },
    };
  },
};
