/**
 * 模板 13：立体几何 3D 旋转与动态截面（solid_3d_section）
 * 正方体 ABCD-A₁B₁C₁D₁ 动态截面演示：
 * - 精确计算平面与凸多面体截交多边形（自动识别矩形 / 梯形 / 五边形 / 正六边形）
 * - 支持鼠标 / 手指拖拽自由旋转 3D 观察视角，自动区分可见实线棱与遮挡虚线棱
 */
import { setupCanvas, drawText, drawDot, drawReadoutBox } from './kit.js';
import { createProj3D, computePlaneSolidSection, vec3Sub, vec3Cross, vec3Dot } from '../math-kernel.js';

// 单位正方体（中心移至原点便于旋转）
const CUBE_VERTS = [
  [0.5, -0.5, -0.5],  // 0: A
  [0.5, 0.5, -0.5],   // 1: B
  [-0.5, 0.5, -0.5],  // 2: C
  [-0.5, -0.5, -0.5], // 3: D
  [0.5, -0.5, 0.5],   // 4: A1
  [0.5, 0.5, 0.5],    // 5: B1
  [-0.5, 0.5, 0.5],   // 6: C1
  [-0.5, -0.5, 0.5],  // 7: D1
];
const CUBE_LABELS = ['A', 'B', 'C', 'D', 'A₁', 'B₁', 'C₁', 'D₁'];
const CUBE_EDGES = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];
// 每个面顶点按外法线逆时针排列
const CUBE_FACES = [
  [0, 3, 2, 1], // 底面 ABCD (z=-0.5, n=(0,0,-1))
  [4, 5, 6, 7], // 顶面 A1B1C1D1 (z=+0.5, n=(0,0,+1))
  [0, 1, 5, 4], // 前面 ABB1A1 (x=+0.5, n=(+1,0,0))
  [2, 3, 7, 6], // 后面 CDD1C1 (x=-0.5, n=(-1,0,0))
  [1, 2, 6, 5], // 右面 BCC1B1 (y=+0.5, n=(0,+1,0))
  [3, 0, 4, 7], // 左面 DAA1D1 (y=-0.5, n=(0,-1,0))
];

function lerp3(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function shapeName(n, t) {
  if (n === 3) return '三角形';
  if (n === 4) return Math.abs(t) < 0.03 ? '矩形（四边形）' : '四边形';
  if (n === 5) return '五边形';
  if (n === 6) return Math.abs(t - 0.5) < 0.04 ? '正六边形' : '六边形';
  return `${n} 边形`;
}

export default {
  id: 'solid_3d_section',
  name: '立体几何 3D 旋转与动态截面',
  defaultDomain: 'math_solid',

  create(canvas, params = {}, pal) {
    // 默认经典考题：E 为 AA1 中点，F 为 BC 中点，动点 P 沿 A1D1 滑动 t ∈ [0, 1]
    // t=0 -> 矩形(4)，0<t<0.5 -> 五边形(5)，t=0.5 -> 正六边形(6)，0.5<t<=1 -> 五边形(5)
    const ptE = params.pointE || [0.5, -0.5, 0];      // AA1 中点
    const ptF = params.pointF || [0, 0.5, -0.5];      // BC 中点
    const slideFrom = params.slideFrom || CUBE_VERTS[4]; // A1
    const slideTo = params.slideTo || CUBE_VERTS[7];     // D1
    const labelE = params.labelE || 'E';
    const labelF = params.labelF || 'F';
    const labelP = params.labelP || 'P(动点)';

    let yaw = Number(params.yaw ?? 0.68);
    let pitch = Number(params.pitch ?? 0.38);
    let currentVal = 0.5;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    canvas.style.cursor = 'grab';
    canvas.style.touchAction = 'none';

    const onDown = (e) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.style.cursor = 'grabbing';
      canvas.setPointerCapture?.(e.pointerId);
    };
    const onMove = (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      yaw += dx * 0.0085;
      pitch = Math.max(-1.15, Math.min(1.15, pitch + dy * 0.0085));
      render(currentVal);
    };
    const onUp = (e) => {
      dragging = false;
      canvas.style.cursor = 'grab';
      canvas.releasePointerCapture?.(e.pointerId);
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);

    function computeState(val) {
      const t = Math.max(0, Math.min(1, Number(val)));
      const ptP = lerp3(slideFrom, slideTo, t);
      const poly = computePlaneSolidSection(CUBE_VERTS, CUBE_EDGES, ptE, ptF, ptP);
      return { t, ptP, poly };
    }

    function render(val) {
      currentVal = val;
      const { ctx, w, h } = setupCanvas(canvas, 310);
      const scale = Math.min(w, h) * 0.44;
      const proj = createProj3D({ yaw, pitch, scale, cx: w * 0.52, cy: h * 0.54, dist: 5.8 });

      // 判定每个面是否朝向观察者，用于区分实线棱与遮挡虚线棱
      const faceVisible = CUBE_FACES.map((f) => {
        const v0 = CUBE_VERTS[f[0]], v1 = CUBE_VERTS[f[1]], v2 = CUBE_VERTS[f[2]];
        const n = vec3Cross(vec3Sub(v1, v0), vec3Sub(v2, v0));
        return vec3Dot(n, proj.camDir) > 0;
      });
      const edgeVisible = CUBE_EDGES.map(([i, j]) =>
        CUBE_FACES.some((f, fi) => faceVisible[fi] && f.includes(i) && f.includes(j))
      );

      const projVerts = CUBE_VERTS.map((v) => proj.project(v));

      // 1. 先画遮挡虚线棱
      ctx.save();
      ctx.strokeStyle = 'rgba(122, 130, 138, 0.55)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([5, 4]);
      CUBE_EDGES.forEach(([i, j], idx) => {
        if (edgeVisible[idx]) return;
        ctx.beginPath();
        ctx.moveTo(projVerts[i].sx, projVerts[i].sy);
        ctx.lineTo(projVerts[j].sx, projVerts[j].sy);
        ctx.stroke();
      });
      ctx.restore();

      // 2. 动态截面多边形（半透明松绿填充 + 粗边界）
      const { t, ptP, poly } = computeState(val);
      if (poly.length >= 3) {
        const pPoly = poly.map((v) => proj.project(v));
        ctx.save();
        ctx.beginPath();
        pPoly.forEach((p, idx) => {
          if (idx === 0) ctx.moveTo(p.sx, p.sy);
          else ctx.lineTo(p.sx, p.sy);
        });
        ctx.closePath();
        ctx.fillStyle = poly.length === 6 ? 'rgba(200, 138, 43, 0.24)' : 'rgba(43, 110, 91, 0.20)';
        ctx.fill();
        ctx.strokeStyle = poly.length === 6 ? pal.crit : pal.pine;
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.restore();

        // 截面顶点小圆点
        for (const p of pPoly) {
          drawDot(ctx, p.sx, p.sy, 3.6, poly.length === 6 ? pal.crit : pal.pine, '#FFFFFF');
        }
      }

      // 3. 再画可见实线棱
      ctx.save();
      ctx.strokeStyle = pal.ink;
      ctx.lineWidth = 1.65;
      CUBE_EDGES.forEach(([i, j], idx) => {
        if (!edgeVisible[idx]) return;
        ctx.beginPath();
        ctx.moveTo(projVerts[i].sx, projVerts[i].sy);
        ctx.lineTo(projVerts[j].sx, projVerts[j].sy);
        ctx.stroke();
      });
      ctx.restore();

      // 4. 滑轨棱高亮提示（A1D1）
      const pFrom = proj.project(slideFrom);
      const pTo = proj.project(slideTo);
      ctx.save();
      ctx.strokeStyle = 'rgba(166, 82, 51, 0.45)';
      ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.moveTo(pFrom.sx, pFrom.sy); ctx.lineTo(pTo.sx, pTo.sy); ctx.stroke();
      ctx.restore();

      // 5. 顶点字母标注
      CUBE_VERTS.forEach((v, idx) => {
        const p = projVerts[idx];
        const dx = p.sx - w * 0.52;
        const dy = p.sy - h * 0.54;
        const len = Math.max(1, Math.hypot(dx, dy));
        drawText(ctx, CUBE_LABELS[idx], p.sx + (dx / len) * 13, p.sy + (dy / len) * 12, {
          color: pal.ink2, align: 'center', baseline: 'middle', font: '600 11.5px Georgia, serif',
        });
      });

      // 6. 三个截点 E、F、P(动点)
      const pE = proj.project(ptE);
      const pF = proj.project(ptF);
      const pP = proj.project(ptP);
      drawDot(ctx, pE.sx, pE.sy, 5, pal.c2, '#FFFFFF');
      drawText(ctx, labelE, pE.sx - 12, pE.sy - 6, { color: pal.c2, font: '700 12px system-ui, sans-serif' });
      drawDot(ctx, pF.sx, pF.sy, 5, pal.c2, '#FFFFFF');
      drawText(ctx, labelF, pF.sx + 9, pF.sy + 4, { color: pal.c2, font: '700 12px system-ui, sans-serif' });
      drawDot(ctx, pP.sx, pP.sy, 6, pal.c3, '#FFFFFF');
      drawText(ctx, labelP, pP.sx + 9, pP.sy - 9, { color: pal.c3, font: '700 12px system-ui, sans-serif' });

      // 7. 信息卡与拖拽提示（窄屏放右下角避免与左上角读数卡重叠）
      drawReadoutBox(ctx, 12, 10, [
        `动点位置 t = ${t.toFixed(2)}`,
        `截面形状：${shapeName(poly.length, t)}（${poly.length} 条边）`,
      ], pal);
      if (w < 380) {
        drawText(ctx, '✋ 拖拽可旋转 3D 视角', w - 10, h - 10, {
          color: pal.ink2, align: 'right', baseline: 'bottom', font: '500 10.5px system-ui, sans-serif',
        });
      } else {
        drawText(ctx, '✋ 拖拽画布可 360° 旋转视角', w - 12, 16, {
          color: pal.ink2, align: 'right', baseline: 'top', font: '500 11px system-ui, sans-serif',
        });
      }
    }

    function describe(val) {
      const { t, poly } = computeState(val);
      return `动点参数 t = ${t.toFixed(2)}，截面为【${shapeName(poly.length, t)}】（共 ${poly.length} 个截点）；支持拖拽旋转 3D 立体视角`;
    }

    function destroy() {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
    }

    return { render, describe, destroy, keyframes: () => [0, 0.25, 0.5, 1] };
  },
};
