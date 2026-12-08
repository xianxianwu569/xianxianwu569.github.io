/**
 * 模板 10：导数与动态切线（derivative_tangent）
 * 切点 (x0, f(x0)) 沿原函数曲线滑动，实时绘制切线与切线斜率 k = f'(x0)，
 * 右上角同步展示迷你导函数 y = f'(x) 图像（正负区间着色 + 极值零点联动）。
 *
 * 任务 5 修复要点：
 * 1. 求值器自动识别真实自变量（x / u / t …），AI 写 g(u)=… 也能正确取样
 * 2. 绘制前先采样并过滤无效点（NaN / 无定义域），杜绝「曲线空白 + 假直线」
 * 3. 自动计算纵轴缩放范围（auto-scale）：值域很小的函数也能撑满画布
 * 4. 切线斜率统一用中心差分（numDerivCentral）
 * 5. 不再误判「不可导」：区分「该点不在定义域内」与「该点确实不可导」
 */
import { setupCanvas, makeWorld, drawAxes, drawText, drawDot, drawReadoutBox, measureReadoutBox } from './kit.js';
import { latexToDisplayText } from '../../core/latex-to-plain.js';
import {
  safeCompile,
  numDerivCentral,
  findRoots,
  autoScaleBounds,
  niceStep,
  getCompileError,
} from '../math-kernel.js';

export default {
  id: 'derivative_tangent',
  name: '导数与动态切线',
  defaultDomain: 'math_func',

  create(canvas, params = {}, pal, sliderCfg = null) {
    const rawExpr = params.expr || '0.25*x^3 - 1.5*x + 0.5';
    // AI 常给 LaTeX 表达式或非 x 变量；safeCompile 会自动转换并识别真实自变量（x/u/t）
    const fnRaw = safeCompile(rawExpr, NaN, { defaultVar: 'x' });
    const fn = (x) => fnRaw(x);
    const varName = fnRaw.varName || 'x';
    const dfn = (x) => numDerivCentral(fn, x);
    const compileError = getCompileError();

    // ---------- 横轴范围：外部指定 > 合理的滑块范围 > 默认 ±4 ----------
    const sliderMin = Number(sliderCfg?.min);
    const sliderMax = Number(sliderCfg?.max);
    const saneSlider =
      Number.isFinite(sliderMin) &&
      Number.isFinite(sliderMax) &&
      sliderMax > sliderMin &&
      Math.abs(sliderMin) <= 50 &&
      Math.abs(sliderMax) <= 50;
    const xmin = Number(params.bounds?.xmin ?? (saneSlider ? sliderMin : -4));
    const xmax = Number(params.bounds?.xmax ?? (saneSlider ? sliderMax : 4));
    const xLo = Math.min(xmin, xmax);
    const xHi = Math.max(xmin, xmax);

    /** 把滑块值映射到横轴坐标：合理滑块直接用；归一化滑块（0..100）按比例铺满横轴 */
    function toX(val) {
      const v = Number(val);
      if (!Number.isFinite(v)) return xLo;
      if (saneSlider) return Math.max(xLo, Math.min(xHi, v));
      const span = sliderMax - sliderMin;
      const t = span > 0 ? (v - sliderMin) / span : 0;
      return xLo + Math.max(0, Math.min(1, t)) * (xHi - xLo);
    }

    // ---------- 采样过滤无效点 + 自动缩放纵轴 ----------
    const scaled = compileError ? null : autoScaleBounds(fn, xLo, xHi, { includeOrigin: true });
    const givenY = params.bounds?.ymin !== undefined && params.bounds?.ymax !== undefined;
    let bounds;
    if (givenY) {
      bounds = { xmin: xLo, xmax: xHi, ymin: params.bounds.ymin, ymax: params.bounds.ymax };
    } else if (scaled) {
      bounds = { xmin: scaled.xmin, xmax: scaled.xmax, ymin: scaled.ymin, ymax: scaled.ymax };
    } else {
      bounds = { xmin: xLo, xmax: xHi, ymin: -4, ymax: 4 };
    }

    const curvePts = scaled ? scaled.points : [];
    const nominalDx = (xHi - xLo) / 360;

    const extremaXs = findRoots(dfn, xLo + 0.1, xHi - 0.1, 180)
      .filter((x) => Number.isFinite(fn(x)))
      .slice(0, 4);

    const label = params.label || `f(${varName}) = ${latexToDisplayText(rawExpr)}`;

    function render(val) {
      const x0 = toX(val);
      const y0 = fn(x0);
      const k = dfn(x0);
      let pointLabel = null;

      const { ctx, w, h } = setupCanvas(canvas, 300);
      const world = makeWorld(w, h, { ...bounds, pad: 28, equalAspect: false });
      drawAxes(ctx, w, h, world, pal, { gridStep: niceStep(bounds.ymax - bounds.ymin) });

      // ---------- 面板与读数卡的几何预算（先算清楚，避免互相压盖） ----------
      // 右上角导函数小图
      const showPanel = w >= 360;
      const iw = 148, ih = 86;
      const ix = w - iw - 12;
      const iy = 12;

      // 左上角读数卡
      let mono;
      if (!Number.isFinite(y0)) mono = '该点不在定义域内（f(x₀) 无定义）';
      else if (!Number.isFinite(k)) mono = '该点不可导（斜率不存在）';
      else if (Math.abs(k) < 0.08) mono = '驻点 / 极值临界 (f\'=0)';
      else if (k > 0) mono = '单调递增 (f\' > 0)';
      else mono = '单调递减 (f\' < 0)';

      const cardLines = [
        label,
        `切点 x₀ = ${x0.toFixed(2)} ｜ f'(x₀) = ${Number.isFinite(k) ? k.toFixed(2) : '—'}`,
        `性态：${mono}`,
      ];
      // 卡片文字可用宽度：必须同时满足
      //   ① 与右上小图并存时止步于小图左缘；② 整体不越过 y 轴（否则压住原点刻度）
      // 放不下时由 measureReadoutBox 自动缩字号 + 折行兜底
      const cardMaxTextW = showPanel
        ? Math.max(140, Math.min(ix - 40, Math.round(w * 0.38)))
        : Math.max(150, Math.min(w - 44, Math.round(w * 0.62)));
      const cardGeo = measureReadoutBox(ctx, cardLines, { maxWidth: cardMaxTextW });
      const cardRect = { x0: 6, y0: 8, x1: 12 + cardGeo.width + 6, y1: 12 + cardGeo.height + 6 };
      const panelRect = { x0: ix - 4, y0: iy - 4, x1: ix + iw + 4, y1: iy + ih + 4 };

      // 0. 表达式无法编译时给出明确提示，而不是画一条空白图
      if (compileError) {
        drawReadoutBox(ctx, 12, 12, [
          label,
          '⚠ 表达式无法解析，曲线未绘制',
          `原因：${compileError}`,
          '提示：交互动图仅支持纯文本数学（如 0.25*x^3-1.5*x+0.5）',
        ], pal, { maxWidth: Math.max(160, w - 44) });
        return;
      }
      // 1. 原函数曲线（用已过滤无效点的采样结果绘制；跨越无定义域处断笔）
      ctx.save();
      ctx.strokeStyle = pal.c1;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      let pen = false;
      let prevX = null;
      let prevY = null;
      for (const p of curvePts) {
        // x 方向出现大跨度 → 中间是无定义域/渐近线，必须断笔，否则会画出假竖线
        if (prevX !== null && Math.abs(p.x - prevX) > nominalDx * 2.5) pen = false;
        const px = world.toX(p.x);
        const py = world.toY(p.y);
        if (!pen) { ctx.moveTo(px, py); pen = true; }
        else ctx.lineTo(px, py);
        prevX = p.x;
        prevY = p.y;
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
        // 切点标注避让：默认右上方，依次尝试右下/左上/左下/正下方，
        // 跳过会压到左上角读数卡或右上角导函数小图的位置（用真实几何，不写死尺寸）
        const px = world.toX(x0);
        const py = world.toY(y0);
        const labelW = 96;
        const labelH = 15;
        const hitsPanel = (x, y) =>
          [cardRect, panelRect].some((r) => x < r.x1 && x + labelW > r.x0 && y < r.y1 && y + labelH > r.y0);
        const candidates = [
          [px + 8, py - 9],
          [px + 8, py + 17],
          [px - labelW - 4, py - 9],
          [px - labelW - 4, py + 17],
          [px - labelW / 2, py + 24],
        ];
        let lx = candidates[0][0];
        let ly = candidates[0][1];
        for (const [cx, cy] of candidates) {
          if (cx < 4 || cx + labelW > w - 4) continue;
          lx = cx;
          ly = cy;
          if (!hitsPanel(cx, cy)) break;
        }
        pointLabel = {
          text: isExt ? `极值点 (${x0.toFixed(2)}, ${y0.toFixed(2)})` : `P(${x0.toFixed(2)}, ${y0.toFixed(2)})`,
          x: lx,
          y: ly,
          color: tanCol,
        };
      }

      // 4. 右上角同步迷你导函数 f'(x) 图像
      if (showPanel) {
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

      // 5. 切点标注最后绘制（压在面板上也清晰），再画左上角读数卡
      if (pointLabel) {
        drawText(ctx, pointLabel.text, pointLabel.x, pointLabel.y, {
          color: pointLabel.color,
          font: '700 11.5px system-ui, sans-serif',
          halo: 'rgba(255, 255, 255, 0.92)',
        });
      }

      // 6. 左上角读数卡
      //    注意：不能把「NaN 斜率」一律说成「不可导」——
      //    f(x0) 本身无定义（如 1/x 在 x=0）时，问题是「不在定义域内」，不是「不可导」
      drawReadoutBox(ctx, 12, 12, cardLines, pal, { maxWidth: cardMaxTextW });
    }

    function describe(val) {
      const x0 = toX(val);
      const y0 = fn(x0);
      const k = dfn(x0);
      if (!Number.isFinite(y0)) {
        return `x₀ = ${x0.toFixed(2)} ｜ 该点不在定义域内，无切线`;
      }
      if (!Number.isFinite(k)) {
        return `x₀ = ${x0.toFixed(2)} ｜ 该点不可导（切线斜率不存在）`;
      }
      const tag = Math.abs(k) < 0.08
        ? '恰达驻点 f\'(x₀)=0'
        : k > 0 ? '切线向上倾斜（递增区间）' : '切线向下倾斜（递减区间）';
      return `x₀ = ${x0.toFixed(2)}，f'(x₀) = ${k.toFixed(2)} · ${tag}`;
    }

    /** 关键帧（极值点）：滑块是归一化区间时要反算回滑块值 */
    function keyframes() {
      return extremaXs.map((x) => {
        if (saneSlider) return Number(x.toFixed(2));
        const t = (x - xLo) / (xHi - xLo || 1);
        return Number((sliderMin + t * (sliderMax - sliderMin)).toFixed(4));
      });
    }

    return { render, describe, keyframes };
  },
};
