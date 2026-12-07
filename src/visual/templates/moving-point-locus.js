/**
 * 模板 11：动点与从动点轨迹（瓜豆 / 中点 / 旋转从动）（moving_point_locus）
 * 主动点 P 沿圆/椭圆/线段/抛物线运动，从动点 Q 按中点、定比或绕定点旋转联动，
 * 实时绘制从动点完整轨迹留痕并标注距离/面积最值。
 */
import { setupCanvas, makeWorld, drawAxes, drawText, drawDot, drawReadoutBox, drawConic } from './kit.js';
import { dist2D, midpoint2D, rotate2D } from '../math-kernel.js';

export default {
  id: 'moving_point_locus',
  name: '动点与从动点轨迹（瓜豆/最值）',
  defaultDomain: 'math_conic',

  create(canvas, params = {}, pal, sliderCfg = {}) {
    const path = params.path || { kind: 'circle', cx: 0, cy: 0, r: 2.2 };
    const fixed = params.fixed || { x: 4, y: 0, label: 'A(4, 0)' };
    const relation = params.relation || 'midpoint'; // 'midpoint' | 'rotate' | 'ratio'
    const ratio = Number(params.ratio ?? 0.5);
    const rotDeg = Number(params.rotDeg ?? 60);
    const rotScale = Number(params.rotScale ?? 1);
    const origin = params.origin || { x: 0, y: 0, label: 'O' };
    const bounds = params.bounds || { xmin: -3.8, xmax: 5.2, ymin: -3.2, ymax: 3.4 };
    const sMin = Number(sliderCfg?.min ?? 0);
    const sMax = Number(sliderCfg?.max ?? 360);

    function pointOnPath(tVal) {
      const rad = (tVal * Math.PI) / 180;
      if (path.kind === 'ellipse') {
        return { x: (path.cx || 0) + (path.a || 3) * Math.cos(rad), y: (path.cy || 0) + (path.b || 2) * Math.sin(rad) };
      }
      if (path.kind === 'segment') {
        const u = Math.max(0, Math.min(1, (tVal - sMin) / Math.max(1e-6, sMax - sMin)));
        const a = path.from || { x: -2, y: 2 };
        const b = path.to || { x: 2, y: 2 };
        return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
      }
      // default circle
      return { x: (path.cx || 0) + (path.r || 2.2) * Math.cos(rad), y: (path.cy || 0) + (path.r || 2.2) * Math.sin(rad) };
    }

    function slavePoint(P) {
      if (relation === 'rotate') {
        const r = rotate2D(P, fixed, (rotDeg * Math.PI) / 180);
        return {
          x: fixed.x + (r.x - fixed.x) * rotScale,
          y: fixed.y + (r.y - fixed.y) * rotScale,
        };
      }
      if (relation === 'ratio') {
        return { x: fixed.x + (P.x - fixed.x) * ratio, y: fixed.y + (P.y - fixed.y) * ratio };
      }
      return midpoint2D(P, fixed);
    }

    // 预采样完整从动轨迹与极值
    const locus = [];
    let dMin = Infinity, dMax = 0;
    const N = 120;
    for (let i = 0; i <= N; i++) {
      const tv = sMin + ((sMax - sMin) * i) / N;
      const P = pointOnPath(tv);
      const Q = slavePoint(P);
      const d = dist2D(origin, Q);
      if (d < dMin) dMin = d;
      if (d > dMax) dMax = d;
      locus.push({ tv, P, Q });
    }

    function render(val) {
      const { ctx, w, h } = setupCanvas(canvas, 300);
      const world = makeWorld(w, h, { ...bounds, pad: 28, equalAspect: true });
      drawAxes(ctx, w, h, world, pal, { gridStep: 1 });

      // 1. 主动点轨道
      if (path.kind === 'segment') {
        const a = path.from || { x: -2, y: 2 }, b = path.to || { x: 2, y: 2 };
        ctx.save();
        ctx.strokeStyle = pal.c1;
        ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(world.toX(a.x), world.toY(a.y)); ctx.lineTo(world.toX(b.x), world.toY(b.y)); ctx.stroke();
        ctx.restore();
      } else {
        drawConic(ctx, world, path, pal.c1, 2);
      }

      // 2. 从动点 Q 完整轨迹（淡虚线）+ 已扫过段（赤陶实线）
      ctx.save();
      ctx.strokeStyle = 'rgba(166, 82, 51, 0.32)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      locus.forEach((s, i) => {
        const px = world.toX(s.Q.x), py = world.toY(s.Q.y);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.strokeStyle = pal.c3;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      let started = false;
      for (const s of locus) {
        if (s.tv > val + 1e-6) break;
        const px = world.toX(s.Q.x), py = world.toY(s.Q.y);
        if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();

      // 3. 当前连线 AP / AQ / OQ
      const P = pointOnPath(val);
      const Q = slavePoint(P);
      const dOQ = dist2D(origin, Q);

      ctx.save();
      ctx.strokeStyle = pal.c2;
      ctx.lineWidth = 1.7;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(world.toX(fixed.x), world.toY(fixed.y));
      ctx.lineTo(world.toX(P.x), world.toY(P.y));
      if (relation === 'rotate') {
        ctx.moveTo(world.toX(fixed.x), world.toY(fixed.y));
        ctx.lineTo(world.toX(Q.x), world.toY(Q.y));
      }
      ctx.stroke();

      // OQ 测量段
      ctx.setLineDash([]);
      ctx.strokeStyle = pal.crit;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(world.toX(origin.x), world.toY(origin.y));
      ctx.lineTo(world.toX(Q.x), world.toY(Q.y));
      ctx.stroke();
      ctx.restore();

      // 4. 点标注
      drawDot(ctx, world.toX(fixed.x), world.toY(fixed.y), 5, pal.pine, '#FFFFFF');
      drawText(ctx, fixed.label || 'A', world.toX(fixed.x) + 8, world.toY(fixed.y) - 8, { color: pal.pine, font: '700 12px system-ui, sans-serif' });

      drawDot(ctx, world.toX(P.x), world.toY(P.y), 5.2, pal.c2, '#FFFFFF');
      drawText(ctx, '主动点 P', world.toX(P.x) + 8, world.toY(P.y) - 8, { color: pal.c2, font: '700 11.5px system-ui, sans-serif' });

      drawDot(ctx, world.toX(Q.x), world.toY(Q.y), 5.6, pal.c3, '#FFFFFF');
      drawText(ctx, params.slaveLabel || '从动点 Q', world.toX(Q.x) + 8, world.toY(Q.y) + 14, { color: pal.c3, font: '700 11.5px system-ui, sans-serif' });

      const relName = relation === 'rotate' ? `绕定点旋转 ${rotDeg}°（瓜豆原理）` : relation === 'ratio' ? `定比 λ = ${ratio}` : '中点联动（位似比 1/2）';
      drawReadoutBox(ctx, 12, 12, [
        `联动：${relName}`,
        `|OQ| = ${dOQ.toFixed(2)}（范围 [${dMin.toFixed(2)}, ${dMax.toFixed(2)}]）`,
      ], pal);
    }

    function describe(val) {
      const Q = slavePoint(pointOnPath(val));
      const d = dist2D(origin, Q);
      return `从动点 Q(${Q.x.toFixed(2)}, ${Q.y.toFixed(2)})，|OQ| = ${d.toFixed(2)}（极值区间 [${dMin.toFixed(2)}, ${dMax.toFixed(2)}]）`;
    }

    return { render, describe, keyframes: () => [0, 90, 180, 270] };
  },
};
