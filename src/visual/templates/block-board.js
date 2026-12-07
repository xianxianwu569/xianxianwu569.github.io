/**
 * 模板 4：板块相对滑动（block_board_slide）
 * 精确积分运动学 + 实时速度矢量 + 右上角迷你 v-t 图像 + 共速时刻高亮
 */
import { setupCanvas, drawArrow, drawText, drawGround, drawDot } from './kit.js';

export default {
  id: 'block_board_slide',
  name: '板块相对滑动',
  defaultDomain: 'mechanics',
  create(canvas, params = {}, pal) {
    const m = params.m ?? 1;
    const M = params.M ?? 3;
    const mu1 = params.mu1 ?? 0.3;
    const v0 = params.v0 ?? 4;
    const L = params.L ?? 2;
    const g = params.g ?? 10;

    // 光滑地面（mu2=0）标准板块模型
    const am = -mu1 * g; // 物块加速度（负）
    const aM = (mu1 * m * g) / M; // 木板加速度（正）
    const tc = v0 / (aM - am); // 共速时间
    const vc = aM * tc; // 共速速度
    const relMax = 0.5 * v0 * tc; // 共速时相对位移

    function stateAt(t) {
      if (t <= tc) {
        const vm = v0 + am * t;
        const vM = aM * t;
        const xm = v0 * t + 0.5 * am * t * t;
        const xM = 0.5 * aM * t * t;
        return { vm, vM, xm, xM, rel: xm - xM, together: Math.abs(t - tc) < 0.025 };
      }
      const dt = t - tc;
      const xm0 = v0 * tc + 0.5 * am * tc * tc;
      const xM0 = 0.5 * aM * tc * tc;
      return {
        vm: vc,
        vM: vc,
        xm: xm0 + vc * dt,
        xM: xM0 + vc * dt,
        rel: xm0 - xM0,
        together: true,
      };
    }

    return {
      keyframes() {
        return [0, +(tc * 0.5).toFixed(2), +tc.toFixed(2), +(tc * 1.5).toFixed(2)];
      },
      render(tVal) {
        const t = Math.max(0, Number(tVal) || 0);
        const st = stateAt(t);
        const { ctx, w, h } = setupCanvas(canvas, 280);

        const groundY = h - 54;
        drawGround(ctx, 18, w - 18, groundY, pal.aux);

        // 水平尺度映射（显示 0 ~ 4.6m）
        const xSpan = Math.max(4.4, L + 2.4);
        const padL = 36;
        const scale = (w - padL - 28) / xSpan;
        const toPx = (xm) => padL + xm * scale;

        // 初始位置虚线参考
        ctx.save();
        ctx.strokeStyle = 'rgba(122,130,138,0.45)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(toPx(0), groundY - 82); ctx.lineTo(toPx(0), groundY); ctx.stroke();
        ctx.restore();
        drawText(ctx, 'B 点', toPx(0), groundY + 20, { color: pal.ink2, align: 'center' });

        // 木板 M
        const boardX = toPx(st.xM);
        const boardW = Math.max(70, L * scale);
        const boardH = 22;
        const boardY = groundY - boardH;
        ctx.save();
        ctx.fillStyle = '#E6EEF2';
        ctx.strokeStyle = pal.c2;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(boardX, boardY, boardW, boardH, 5);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        drawText(ctx, `木板 M (${M}kg)`, boardX + boardW / 2, boardY + 15, {
          color: pal.c2,
          align: 'center',
          font: '700 11.5px system-ui, sans-serif',
        });

        // 物块 m（限制不超过木板右端展示，标注相对位移）
        const blockW = 30;
        const blockH = 26;
        const relClamped = Math.min(st.rel, L);
        const blockX = boardX + relClamped * scale - (relClamped >= L ? blockW : 0);
        const blockY = boardY - blockH;
        ctx.save();
        ctx.fillStyle = st.together ? '#FBEFD9' : '#F6E5DE';
        ctx.strokeStyle = st.together ? pal.crit : pal.c1;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(blockX, blockY, blockW, blockH, 5);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        drawText(ctx, 'm', blockX + blockW / 2, blockY + 17, {
          color: st.together ? pal.crit : pal.c1,
          align: 'center',
          font: 'italic 700 13px Georgia, serif',
        });

        // 速度矢量
        const vScale = 14;
        if (st.vm > 0.05) {
          drawArrow(ctx, blockX + blockW / 2, blockY - 12, blockX + blockW / 2 + st.vm * vScale, blockY - 12, pal.c1, 2, 7);
          drawText(ctx, `vₘ=${st.vm.toFixed(1)}`, blockX + blockW / 2 + st.vm * vScale + 4, blockY - 8, { color: pal.c1, font: '700 11px system-ui, sans-serif' });
        }
        if (st.vM > 0.05) {
          drawArrow(ctx, boardX + boardW - 14, boardY + boardH + 14, boardX + boardW - 14 + st.vM * vScale, boardY + boardH + 14, pal.c2, 2, 7);
          drawText(ctx, `v_M=${st.vM.toFixed(1)}`, boardX + boardW - 10 + st.vM * vScale, boardY + boardH + 18, { color: pal.c2, font: '700 11px system-ui, sans-serif' });
        }

        // 相对位移标注条
        if (relClamped > 0.08) {
          const ry = blockY - 34;
          ctx.save();
          ctx.strokeStyle = pal.pine;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(boardX, ry); ctx.lineTo(blockX + blockW / 2, ry);
          ctx.stroke();
          ctx.restore();
          drawText(ctx, `Δx=${st.rel.toFixed(2)}m`, (boardX + blockX + blockW / 2) / 2, ry - 5, {
            color: pal.pine,
            align: 'center',
            font: '700 11px system-ui, sans-serif',
          });
        }

        // 右上角迷你 v-t 图像
        const gx = w - 166;
        const gy = 14;
        const gw = 150;
        const gh = 86;
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.strokeStyle = '#E8E5DC';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.roundRect(gx, gy, gw, gh, 8); ctx.fill(); ctx.stroke();

        const tmax = tc * 1.6;
        const vmax = v0 * 1.15;
        const tx = (tt) => gx + 18 + (Math.min(tt, tmax) / tmax) * (gw - 28);
        const vy = (vv) => gy + gh - 16 - (vv / vmax) * (gh - 28);

        // 轴
        ctx.strokeStyle = pal.axis;
        ctx.beginPath();
        ctx.moveTo(gx + 18, gy + 10); ctx.lineTo(gx + 18, gy + gh - 16); ctx.lineTo(gx + gw - 8, gy + gh - 16);
        ctx.stroke();

        // 阴影面积 = 相对位移
        ctx.fillStyle = 'rgba(43,110,91,0.12)';
        ctx.beginPath();
        ctx.moveTo(tx(0), vy(v0));
        ctx.lineTo(tx(tc), vy(vc));
        ctx.lineTo(tx(0), vy(0));
        ctx.closePath();
        ctx.fill();

        // vm 线
        ctx.strokeStyle = pal.c1; ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.moveTo(tx(0), vy(v0)); ctx.lineTo(tx(tc), vy(vc)); ctx.lineTo(tx(tmax), vy(vc)); ctx.stroke();
        // vM 线
        ctx.strokeStyle = pal.c2; ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.moveTo(tx(0), vy(0)); ctx.lineTo(tx(tc), vy(vc)); ctx.lineTo(tx(tmax), vy(vc)); ctx.stroke();

        // 当前时间竖线
        const curX = tx(t);
        ctx.strokeStyle = pal.crit; ctx.setLineDash([2, 2]); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(curX, gy + 10); ctx.lineTo(curX, gy + gh - 16); ctx.stroke();
        ctx.setLineDash([]);
        drawDot(ctx, curX, vy(st.vm), 3.2, pal.c1, null);
        drawDot(ctx, curX, vy(st.vM), 3.2, pal.c2, null);
        drawText(ctx, 'v-t 图像', gx + gw - 10, gy + 20, { color: pal.ink2, align: 'right', font: '700 10.5px system-ui, sans-serif' });
        drawText(ctx, `t共=${tc.toFixed(1)}s`, tx(tc), gy + gh - 4, { color: pal.ink2, align: 'center', font: '600 10px system-ui, sans-serif' });
        ctx.restore();
      },
      describe(tVal) {
        const t = Math.max(0, Number(tVal) || 0);
        const st = stateAt(t);
        const phase = t < tc - 0.02
          ? '相对滑动中（m 匀减速，M 匀加速）'
          : Math.abs(t - tc) <= 0.04
            ? `恰好共速！Δx = ${relMax.toFixed(2)} m = L（恰不滑出）`
            : '共速后无摩擦，一起匀速运动';
        return `t = ${t.toFixed(2)} s ｜ vₘ = ${st.vm.toFixed(2)} m/s, v_M = ${st.vM.toFixed(2)} m/s ｜ ${phase}`;
      },
    };
  },
};
