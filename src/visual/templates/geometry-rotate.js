/**
 * 模板 12：平面几何旋转与翻折（geometry_rotate）
 * 支持手拉手旋转（绕定点旋转三角形/线段）与轴对称翻折，保留原虚线骨架、旋转圆弧轨迹与实时夹角/距离读数。
 */
import { setupCanvas, makeWorld, drawAxes, drawText, drawDot, drawReadoutBox } from './kit.js';
import { rotate2D, dist2D } from '../math-kernel.js';

export default {
  id: 'geometry_rotate',
  name: '平面几何旋转与翻折',
  defaultDomain: 'math_trig_vec',

  create(canvas, params = {}, pal) {
    const center = params.center || { x: 0, y: 0, label: 'O' };
    // 固定大三角形 OAB + 绕 O 旋转的小三角形 OCD（经典手拉手模型）
    const basePoly = params.basePoly || [
      { x: 0, y: 0, label: 'O' },
      { x: 3.0, y: 0, label: 'A' },
      { x: 1.5, y: 2.598, label: 'B' },
    ];
    const rotPoly = params.rotPoly || [
      { x: 0, y: 0, label: 'O' },
      { x: 1.8, y: 0, label: 'C' },
      { x: 0.9, y: 1.559, label: 'D' },
    ];
    const linkPairs = params.linkPairs || [
      { baseIdx: 1, rotIdx: 1, label: 'AC' },
      { baseIdx: 2, rotIdx: 2, label: 'BD' },
    ];
    const bounds = params.bounds || { xmin: -3.2, xmax: 3.8, ymin: -2.2, ymax: 3.4 };

    function render(val) {
      const deg = Number(val);
      const rad = (deg * Math.PI) / 180;
      const { ctx, w, h } = setupCanvas(canvas, 300);
      const world = makeWorld(w, h, { ...bounds, pad: 24, equalAspect: true });
      drawAxes(ctx, w, h, world, pal, { gridStep: 1 });

      const rotated = rotPoly.map((p) => ({
        ...rotate2D(p, center, rad),
        label: p.label === center.label ? p.label : `${p.label}'`,
      }));

      // 1. 旋转轨迹圆弧（从初始位置到当前位置）
      ctx.save();
      ctx.strokeStyle = 'rgba(200, 138, 43, 0.36)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 4]);
      for (let i = 1; i < rotPoly.length; i++) {
        const p0 = rotPoly[i];
        const r = dist2D(center, p0);
        if (r < 0.05) continue;
        const a0 = Math.atan2(-(p0.y - center.y), p0.x - center.x);
        const a1 = a0 - rad;
        ctx.beginPath();
        ctx.arc(world.toX(center.x), world.toY(center.y), world.len(r), a0, a1, rad > 0);
        ctx.stroke();
      }
      ctx.restore();

      // 2. 固定基图形
      ctx.save();
      ctx.fillStyle = pal.tint;
      ctx.strokeStyle = pal.c1;
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      basePoly.forEach((p, i) => {
        const px = world.toX(p.x), py = world.toY(p.y);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // 3. 原位置旋转图形（淡虚线骨架）
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 107, 140, 0.35)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      rotPoly.forEach((p, i) => {
        const px = world.toX(p.x), py = world.toY(p.y);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.stroke();
      ctx.restore();

      // 4. 旋转后的图形
      ctx.save();
      ctx.fillStyle = pal.tintWarm;
      ctx.strokeStyle = pal.c3;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      rotated.forEach((p, i) => {
        const px = world.toX(p.x), py = world.toY(p.y);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // 5. 手拉手对应连线（如 AC' 与 BD'）
      const distInfo = [];
      linkPairs.forEach((lp, idx) => {
        const p1 = basePoly[lp.baseIdx];
        const p2 = rotated[lp.rotIdx];
        if (!p1 || !p2) return;
        const col = idx === 0 ? pal.c2 : pal.crit;
        ctx.save();
        ctx.strokeStyle = col;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(world.toX(p1.x), world.toY(p1.y));
        ctx.lineTo(world.toX(p2.x), world.toY(p2.y));
        ctx.stroke();
        ctx.restore();
        distInfo.push(`|${lp.label}'| = ${dist2D(p1, p2).toFixed(2)}`);
      });

      // 6. 顶点标注
      for (const p of basePoly) {
        drawDot(ctx, world.toX(p.x), world.toY(p.y), 4.2, pal.c1, '#FFFFFF');
        if (p.label) drawText(ctx, p.label, world.toX(p.x) + 7, world.toY(p.y) - 7, { color: pal.c1, font: '700 12px system-ui, sans-serif' });
      }
      for (let i = 1; i < rotated.length; i++) {
        const p = rotated[i];
        drawDot(ctx, world.toX(p.x), world.toY(p.y), 4.8, pal.c3, '#FFFFFF');
        drawText(ctx, p.label, world.toX(p.x) + 7, world.toY(p.y) - 7, { color: pal.c3, font: '700 12px system-ui, sans-serif' });
      }

      drawReadoutBox(ctx, 12, 12, [
        `旋转角 θ = ${deg.toFixed(0)}°`,
        distInfo.join(' ， ') || '绕定点刚性旋转保持全等',
      ], pal);
    }

    function describe(val) {
      const deg = Number(val);
      const rad = (deg * Math.PI) / 180;
      const p1 = basePoly[1], r1 = rotate2D(rotPoly[1], center, rad);
      const p2 = basePoly[2], r2 = rotate2D(rotPoly[2], center, rad);
      return `旋转角 θ = ${deg.toFixed(0)}°，|AC'| = ${dist2D(p1, r1).toFixed(2)} = |BD'| = ${dist2D(p2, r2).toFixed(2)}（△OAC' ≅ △OBD' 全等不变）`;
    }

    return { render, describe, keyframes: () => [0, 30, 60, 120] };
  },
};
