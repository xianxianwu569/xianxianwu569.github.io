/**
 * Canvas 2D 高 DPI 教研绘图工具包（暖纸质深松绿 + 领域专属色板）
 */
export function getDomainPalette(domain = 'mechanics') {
  if (domain === 'em_field' || domain === 'em_induction') {
    return {
      bg: '#FCFBF8',
      grid: '#EFECE3',
      axis: '#9A978C',
      ink: '#1E2E26',
      ink2: '#5E6862',
      pine: '#2B6E5B',
      crit: '#C88A2B',
      c1: '#B87A28', // 琥珀金（电场/电源）
      c2: '#3F6A8A', // 靛灰蓝（磁场）
      c3: '#B5493A', // 赤陶红（轨迹/感应电流）
      aux: '#3B424A', // 深炭灰（导轨/极板）
      tint: 'rgba(63, 106, 138, 0.07)',
      tintWarm: 'rgba(184, 122, 40, 0.08)',
    };
  }
  if (String(domain || '').startsWith('math_')) {
    return {
      bg: '#FCFBF8',
      grid: '#EFECE3',
      axis: '#9A978C',
      ink: '#1E2E26',
      ink2: '#5E6862',
      pine: '#2B6E5B',
      crit: '#C88A2B',
      c1: '#2B6E5B', // 深松绿（主曲线/主图形）
      c2: '#386B8C', // 石板蓝（动直线/从动点/导函数）
      c3: '#A65233', // 赤陶棕（切线/轨迹/旋转后图形）
      aux: '#7A828A',
      tint: 'rgba(43, 110, 91, 0.08)',
      tintWarm: 'rgba(200, 138, 43, 0.11)',
    };
  }
  // mechanics 默认力学
  return {
    bg: '#FCFBF8',
    grid: '#EFECE3',
    axis: '#9A978C',
    ink: '#1E2E26',
    ink2: '#5E6862',
    pine: '#2B6E5B',
    crit: '#C88A2B',
    c1: '#A65233', // 赤陶棕
    c2: '#386B8C', // 石板蓝
    c3: '#4A7D58', // 橄榄绿
    aux: '#7A828A', // 辅助线灰
    tint: 'rgba(56, 107, 140, 0.06)',
    tintWarm: 'rgba(166, 82, 51, 0.08)',
  };
}

export function setupCanvas(canvas, cssHeight = 280) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.parentElement?.getBoundingClientRect();
  const w = Math.max(280, Math.round((rect && rect.width) || 520));
  const h = cssHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.height = `${h}px`;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#FCFBF8';
  ctx.fillRect(0, 0, w, h);
  return { ctx, w, h };
}

export function makeWorld(w, h, { xmin, xmax, ymin, ymax, pad = 28, equalAspect = true }) {
  const innerW = w - pad * 2;
  const innerH = h - pad * 2;
  const spanX = xmax - xmin;
  const spanY = ymax - ymin;
  let sx = innerW / spanX;
  let sy = innerH / spanY;
  if (equalAspect) {
    const s = Math.min(sx, sy);
    sx = s;
    sy = s;
  }
  const cx = (xmin + xmax) / 2;
  const cy = (ymin + ymax) / 2;
  const ox = w / 2 - cx * sx;
  const oy = h / 2 + cy * sy;
  return {
    sx,
    sy,
    toX: (x) => ox + x * sx,
    toY: (y) => oy - y * sy,
    len: (r) => r * sx,
  };
}

export function drawAxes(ctx, w, h, world, pal, { xLabel = 'x', yLabel = 'y', gridStep = 1 } = {}) {
  const x0 = world.toX(0);
  const y0 = world.toY(0);

  // 轻网格
  if (gridStep > 0) {
    ctx.save();
    ctx.strokeStyle = pal.grid;
    ctx.lineWidth = 1;
    const stepPx = world.sx * gridStep;
    if (stepPx >= 14) {
      for (let x = x0 % stepPx; x < w; x += stepPx) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      }
      const stepPy = world.sy * gridStep;
      for (let y = y0 % stepPy; y < h; y += stepPy) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 坐标轴
  ctx.save();
  ctx.strokeStyle = pal.axis;
  ctx.lineWidth = 1.2;
  if (y0 >= 8 && y0 <= h - 8) {
    drawArrow(ctx, 14, y0, w - 14, y0, pal.axis, 1.2, 7);
    drawText(ctx, xLabel, w - 16, y0 + 15, { color: pal.ink2, align: 'right', font: 'italic 12px Georgia, serif' });
  }
  if (x0 >= 8 && x0 <= w - 8) {
    drawArrow(ctx, x0, h - 12, x0, 14, pal.axis, 1.2, 7);
    drawText(ctx, yLabel, x0 + 10, 18, { color: pal.ink2, align: 'left', font: 'italic 12px Georgia, serif' });
  }
  if (x0 >= 16 && x0 <= w - 16 && y0 >= 16 && y0 <= h - 16) {
    drawText(ctx, 'O', x0 - 11, y0 + 14, { color: pal.ink2, align: 'right', font: 'italic 12px Georgia, serif' });
  }
  ctx.restore();
}

export function drawArrow(ctx, x1, y1, x2, y2, color = '#1E2E26', lineWidth = 2, head = 8) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return;
  const ang = Math.atan2(dy, dx);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(ang - 0.42), y2 - head * Math.sin(ang - 0.42));
  ctx.lineTo(x2 - head * Math.cos(ang + 0.42), y2 - head * Math.sin(ang + 0.42));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawText(ctx, text, x, y, { color = '#1E2E26', align = 'left', baseline = 'alphabetic', font = '600 12px system-ui, sans-serif', halo = '' } = {}) {
  ctx.save();
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.font = font;
  if (halo) {
    // 白色描边光晕：让文字压在任何底色/面板上都清晰可读
    ctx.lineWidth = 3;
    ctx.strokeStyle = halo;
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

export function drawDot(ctx, x, y, r = 4.5, fill = '#2B6E5B', stroke = '#FFFFFF') {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  ctx.restore();
}

export function drawFieldSymbols(ctx, rect, dir = 'out', color = 'rgba(63,106,138,0.42)', spacing = 36) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.1;
  for (let x = rect.x + spacing * 0.6; x < rect.x + rect.w - 10; x += spacing) {
    for (let y = rect.y + spacing * 0.6; y < rect.y + rect.h - 10; y += spacing) {
      if (dir === 'out') {
        ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, 1.5, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x - 2.6, y - 2.6); ctx.lineTo(x + 2.6, y + 2.6);
        ctx.moveTo(x + 2.6, y - 2.6); ctx.lineTo(x - 2.6, y + 2.6);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

export function drawGround(ctx, x1, x2, y, color = '#7A828A') {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
  ctx.lineWidth = 1;
  for (let x = x1 + 6; x < x2; x += 12) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - 6, y + 7);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 量算读数卡几何（与 drawReadoutBox 共用同一套度量，避免两处算式漂移）
 * - maxWidth > 0 时：先按 0.5px 步长缩小字号（最多缩到 minFont），
 *   仍放不下再按字符折行（CJK 友好，逐字符断行）
 * 返回 { lines, fontSize, width, height, padX, padY, lh }
 */
export function measureReadoutBox(ctx, lines, opts = {}) {
  const { maxWidth = 0, minFont = 8.5, fontSize = 11.5 } = opts;
  const family = 'system-ui, -apple-system, sans-serif';
  const setFont = (s) => { ctx.font = `600 ${s}px ${family}`; };
  setFont(fontSize);

  let out = Array.isArray(lines) ? lines.map((l) => String(l)) : [];
  let maxW = 0;
  for (const ln of out) maxW = Math.max(maxW, ctx.measureText(ln).width);

  let fs = fontSize;
  if (maxWidth > 0 && maxW > maxWidth) {
    while (maxW > maxWidth && fs > minFont) {
      fs = Math.max(minFont, Math.round((fs - 0.5) * 2) / 2);
      setFont(fs);
      maxW = 0;
      for (const ln of out) maxW = Math.max(maxW, ctx.measureText(ln).width);
    }
    if (maxW > maxWidth) {
      const wrapped = [];
      for (const ln of out) {
        let cur = '';
        for (const ch of ln) {
          const test = cur + ch;
          if (ctx.measureText(test).width > maxWidth && cur) {
            wrapped.push(cur);
            cur = ch;
          } else {
            cur = test;
          }
        }
        if (cur) wrapped.push(cur);
      }
      if (wrapped.length) {
        out = wrapped;
        maxW = 0;
        for (const ln of out) maxW = Math.max(maxW, ctx.measureText(ln).width);
      }
    }
  }

  const padX = 10;
  const padY = 7;
  const lh = 17;
  return {
    lines: out,
    fontSize: fs,
    width: maxW + padX * 2,
    height: out.length * lh + padY * 2 - 3,
    padX,
    padY,
    lh,
  };
}

export function drawReadoutBox(ctx, x, y, lines, pal, opts = {}) {
  if (!lines || !lines.length) return;
  ctx.save();
  const g = measureReadoutBox(ctx, lines, opts);
  ctx.font = `600 ${g.fontSize}px system-ui, -apple-system, sans-serif`;
  const bw = g.width;
  const bh = g.height;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.strokeStyle = '#E8E5DC';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, bw, bh, 8);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = pal.ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  g.lines.forEach((ln, i) => {
    ctx.fillText(ln, x + g.padX, y + g.padY + i * g.lh);
  });
  ctx.restore();
}

export function drawConic(ctx, world, conic, color, lineWidth = 2.2) {
  const kind = conic.kind || 'ellipse';
  const cx = conic.cx || 0;
  const cy = conic.cy || 0;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;

  if (kind === 'circle') {
    const r = conic.r || conic.a || 2;
    ctx.beginPath();
    ctx.ellipse(world.toX(cx), world.toY(cy), Math.abs(r * world.sx), Math.abs(r * world.sy), 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (kind === 'ellipse') {
    const a = conic.a || 3;
    const b = conic.b || 2;
    ctx.beginPath();
    ctx.ellipse(world.toX(cx), world.toY(cy), Math.abs(a * world.sx), Math.abs(b * world.sy), 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (kind === 'hyperbola') {
    const a = conic.a || 2;
    const b = conic.b || 1.5;
    for (const sign of [-1, 1]) {
      ctx.beginPath();
      let started = false;
      for (let u = -2.1; u <= 2.1; u += 0.04) {
        const x = cx + sign * a * Math.cosh(u);
        const y = cy + b * Math.sinh(u);
        const px = world.toX(x);
        const py = world.toY(y);
        if (!started) { ctx.moveTo(px, py); started = true; }
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  } else if (kind === 'parabola') {
    const p = conic.p || 2;
    ctx.beginPath();
    let started = false;
    for (let u = -4.5; u <= 4.5; u += 0.05) {
      const x = conic.axis === 'y' ? cx + u : cx + (u * u) / (2 * p);
      const y = conic.axis === 'y' ? cy + (u * u) / (2 * p) : cy + u;
      const px = world.toX(x);
      const py = world.toY(y);
      if (!started) { ctx.moveTo(px, py); started = true; }
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();
}
