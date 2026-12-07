/**
 * 模板 8：单 / 双杆切割收尾速度（rod_cutting_terminal）
 * 恒力 F 拉动导体棒在匀强磁场导轨上切割磁感线：a 减小的变加速 → 收尾匀速 v_m = FR / (B²L²)
 */
import { setupCanvas, drawArrow, drawText, drawFieldSymbols, drawDot } from './kit.js';

export default {
  id: 'rod_cutting_terminal',
  name: '单 / 双杆切割收尾速度',
  defaultDomain: 'em_induction',
  create(canvas, params = {}, pal) {
    const B = params.B ?? 1;
    const L = params.L ?? 1;
    const R = params.R ?? 2;
    const m = params.m ?? 0.5;
    const F = params.F ?? 2;
    const vm = (F * R) / (B * B * L * L); // 收尾速度
    const tau = (m * R) / (B * B * L * L); // 时间常数

    function stateAt(t) {
      const e = Math.exp(-t / tau);
      const v = vm * (1 - e);
      const a = (F / m) * e;
      const I = (B * L * v) / R;
      const Fa = B * I * L;
      const x = vm * (t - tau * (1 - e));
      return { v, a, I, Fa, x };
    }

    return {
      keyframes() {
        return [0, +tau.toFixed(2), +(tau * 2).toFixed(2), +(tau * 4.5).toFixed(2)];
      },
      render(tVal) {
        const t = Math.max(0, Number(tVal) || 0);
        const st = stateAt(t);
        const { ctx, w, h } = setupCanvas(canvas, 280);

        const railTop = 128;
        const railBot = 220;
        const railL = 42;
        const railR = w - 26;

        // 磁场区底纹
        ctx.save();
        ctx.fillStyle = pal.tint;
        ctx.fillRect(railL + 16, railTop, railR - railL - 16, railBot - railTop);
        ctx.restore();
        drawFieldSymbols(ctx, { x: railL + 18, y: railTop + 4, w: railR - railL - 24, h: railBot - railTop - 8 }, 'in', 'rgba(63,106,138,0.34)', 38);

        // 上下导轨 + 左端电阻 R
        ctx.save();
        ctx.strokeStyle = pal.aux;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(railL, railTop); ctx.lineTo(railR, railTop);
        ctx.moveTo(railL, railBot); ctx.lineTo(railR, railBot);
        ctx.moveTo(railL, railTop); ctx.lineTo(railL, railBot);
        ctx.stroke();

        // 电阻矩形
        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = pal.c1;
        ctx.lineWidth = 2;
        ctx.fillRect(railL - 8, (railTop + railBot) / 2 - 22, 16, 44);
        ctx.strokeRect(railL - 8, (railTop + railBot) / 2 - 22, 16, 44);
        ctx.restore();
        drawText(ctx, 'R', railL - 22, (railTop + railBot) / 2 + 4, { color: pal.c1, font: 'italic 700 13px Georgia, serif' });

        // 导体棒位置（按最大观察时间 5*tau 缩放）
        const xMax = stateAt(tau * 5).x || 1;
        const rodX = railL + 46 + (Math.min(st.x, xMax) / xMax) * (railR - railL - 108);
        ctx.save();
        ctx.strokeStyle = pal.c3;
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(rodX, railTop - 6);
        ctx.lineTo(rodX, railBot + 6);
        ctx.stroke();
        ctx.restore();

        const midY = (railTop + railBot) / 2;
        // 恒定外力 F（向右）
        drawArrow(ctx, rodX + 4, midY - 12, rodX + 4 + 44, midY - 12, pal.pine, 2.2, 8);
        drawText(ctx, `F=${F}N`, rodX + 52, midY - 8, { color: pal.pine });

        // 安培力 F安（向左，随 v 增大最终等于 F）
        const faLen = (st.Fa / F) * 44;
        if (faLen > 2) {
          drawArrow(ctx, rodX - 4, midY + 12, rodX - 4 - faLen, midY + 12, pal.c3, 2.2, 8);
          drawText(ctx, `F安=${st.Fa.toFixed(2)}N`, rodX - faLen - 10, midY + 16, { color: pal.c3, align: 'right' });
        }

        // 顶部迷你 v-t 渐近曲线
        const gx = w - 210;
        const gy = 12;
        const gw = 194;
        const gh = 92;
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,0.94)';
        ctx.strokeStyle = '#E8E5DC';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.roundRect(gx, gy, gw, gh, 8); ctx.fill(); ctx.stroke();

        const tmax = tau * 5;
        const tx = (tt) => gx + 20 + (Math.min(tt, tmax) / tmax) * (gw - 32);
        const vy = (vv) => gy + gh - 16 - (vv / (vm * 1.18)) * (gh - 28);

        ctx.strokeStyle = pal.axis;
        ctx.beginPath();
        ctx.moveTo(gx + 20, gy + 10); ctx.lineTo(gx + 20, gy + gh - 16); ctx.lineTo(gx + gw - 8, gy + gh - 16);
        ctx.stroke();

        // 渐近线 v_m
        ctx.strokeStyle = pal.crit; ctx.setLineDash([4, 3]); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(gx + 20, vy(vm)); ctx.lineTo(gx + gw - 10, vy(vm)); ctx.stroke();
        ctx.setLineDash([]);
        drawText(ctx, `vₘ=${vm.toFixed(1)}`, gx + gw - 10, vy(vm) - 4, { color: pal.crit, align: 'right', font: '700 10px system-ui, sans-serif' });

        // v(t) 曲线
        ctx.strokeStyle = pal.c2; ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i <= 50; i++) {
          const tt = (i / 50) * tmax;
          const vv = vm * (1 - Math.exp(-tt / tau));
          if (i === 0) ctx.moveTo(tx(tt), vy(vv));
          else ctx.lineTo(tx(tt), vy(vv));
        }
        ctx.stroke();
        drawDot(ctx, tx(t), vy(st.v), 4, pal.c3, '#fff');
        ctx.restore();

        drawText(ctx, `B = ${B} T（向里）`, 18, 24, { color: pal.c2 });
        drawText(ctx, `收尾速度 vₘ = FR/(B²L²) = ${vm.toFixed(2)} m/s`, 18, 44, { color: pal.ink });
        drawText(ctx, `感应电流 I = ${st.I.toFixed(2)} A，加速度 a = ${st.a.toFixed(2)} m/s²`, 18, 64, { color: pal.ink2 });
      },
      describe(tVal) {
        const t = Math.max(0, Number(tVal) || 0);
        const st = stateAt(t);
        const nearMax = st.v / vm > 0.96;
        return `t = ${t.toFixed(2)} s ｜ v = ${st.v.toFixed(2)} m/s, a = ${st.a.toFixed(2)} m/s² ｜ ${nearMax ? '接近匀速收尾（F安 ≈ F）' : 'v 增大 → F安增大 → 加速度 a 减小'}`;
      },
    };
  },
};
