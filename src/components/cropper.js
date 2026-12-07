/**
 * 轻量矩形框选裁剪器（APP_SPEC §4.2.2）
 * 支持鼠标与触屏拖拽框选；可「保存为新图（保留原图，一页多题精准拆分）」或「替换原图」。
 */
import { h } from '../core/dom.js';
import { cropImage, loadImageFromBlob } from '../core/image-utils.js';
import { icon } from './icons.js';
import { toast } from './toast.js';

const MIN_SIZE = 12; // 屏幕像素

/**
 * @returns {Promise<{mode:'new'|'replace', blob:Blob, size:number}|null>}
 */
export function openCropper(blob, { title = '框选裁剪单题' } = {}) {
  return new Promise((resolve) => {
    const root = document.getElementById('overlay-root') || document.body;
    let closed = false;
    let rect = null; // 屏幕坐标（相对 stage）
    let dragStart = null;
    let nat = { w: 1, h: 1 };
    let imgUrl = null;

    const img = h('img', { className: 'crop-img', alt: '待裁剪原图', draggable: 'false' });
    const sel = h('div', { className: 'crop-sel hidden' });
    const hint = h('div', { className: 'crop-hint' }, '按住并拖动，框出一道完整的题目');
    const stage = h('div', { className: 'crop-stage', style: { touchAction: 'none' } }, img, sel, hint);
    const info = h('span', { className: 'crop-info' }, '尚未框选');

    const newBtn = h('button', { type: 'button', className: 'btn btn-primary', disabled: true }, '保存为新图（保留原图）');
    const replaceBtn = h('button', { type: 'button', className: 'btn btn-outline', disabled: true }, '替换原图');
    const resetBtn = h('button', { type: 'button', className: 'btn btn-ghost btn-sm' }, '重新框选');
    const cancelBtn = h('button', { type: 'button', className: 'btn btn-outline' }, '取消');

    const scrim = h('div', { className: 'scrim' });
    const modal = h(
      'div',
      { className: 'modal modal-lg crop-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h(
        'div',
        { className: 'modal-head' },
        h('h3', { className: 'modal-title' }, title),
        h('button', { type: 'button', className: 'btn btn-ghost btn-icon', 'aria-label': '关闭', html: icon('close'), onClick: () => finish(null) })
      ),
      h('div', { className: 'modal-body' }, h('div', { className: 'crop-bar' }, info, resetBtn), stage),
      h('div', { className: 'modal-foot' }, cancelBtn, replaceBtn, newBtn)
    );
    const wrap = h('div', { className: 'modal-wrap' }, modal);

    function clampPoint(clientX, clientY) {
      const b = img.getBoundingClientRect();
      const x = Math.min(Math.max(clientX - b.left, 0), b.width);
      const y = Math.min(Math.max(clientY - b.top, 0), b.height);
      return { x, y, b };
    }

    function drawSel() {
      if (!rect) {
        sel.classList.add('hidden');
        return;
      }
      const imgLeft = img.offsetLeft;
      const imgTop = img.offsetTop;
      sel.classList.remove('hidden');
      sel.style.left = `${imgLeft + rect.x}px`;
      sel.style.top = `${imgTop + rect.y}px`;
      sel.style.width = `${rect.w}px`;
      sel.style.height = `${rect.h}px`;
    }

    function updateInfo() {
      const ok = rect && rect.w >= MIN_SIZE && rect.h >= MIN_SIZE;
      newBtn.disabled = !ok;
      replaceBtn.disabled = !ok;
      if (ok) {
        const k = nat.w / img.getBoundingClientRect().width;
        info.textContent = `已框选 ${Math.round(rect.w * k)} × ${Math.round(rect.h * k)} 像素`;
      } else {
        info.textContent = '尚未框选';
      }
    }

    stage.addEventListener('pointerdown', (e) => {
      if (e.target !== img && e.target !== sel && e.target !== stage && e.target !== hint) return;
      const p = clampPoint(e.clientX, e.clientY);
      dragStart = { x: p.x, y: p.y };
      rect = { x: p.x, y: p.y, w: 0, h: 0 };
      hint.classList.add('hidden');
      stage.setPointerCapture?.(e.pointerId);
      drawSel();
      e.preventDefault();
    });
    stage.addEventListener('pointermove', (e) => {
      if (!dragStart) return;
      const p = clampPoint(e.clientX, e.clientY);
      rect = {
        x: Math.min(dragStart.x, p.x),
        y: Math.min(dragStart.y, p.y),
        w: Math.abs(p.x - dragStart.x),
        h: Math.abs(p.y - dragStart.y),
      };
      drawSel();
      updateInfo();
    });
    const endDrag = (e) => {
      if (!dragStart) return;
      dragStart = null;
      stage.releasePointerCapture?.(e.pointerId);
      if (rect && (rect.w < MIN_SIZE || rect.h < MIN_SIZE)) {
        rect = null;
        drawSel();
      }
      updateInfo();
    };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);

    resetBtn.addEventListener('click', () => {
      rect = null;
      hint.classList.remove('hidden');
      drawSel();
      updateInfo();
    });

    async function doCrop(mode) {
      if (!rect) return;
      const b = img.getBoundingClientRect();
      const kx = nat.w / b.width;
      const ky = nat.h / b.height;
      newBtn.disabled = true;
      replaceBtn.disabled = true;
      try {
        const out = await cropImage(blob, { x: rect.x * kx, y: rect.y * ky, w: rect.w * kx, h: rect.h * ky });
        finish({ mode, blob: out.blob, size: out.size, width: out.width, height: out.height });
      } catch (err) {
        console.error('[crop]', err);
        toast(`裁剪失败：${err?.message || err}`, 'err');
        updateInfo();
      }
    }
    newBtn.addEventListener('click', () => doCrop('new'));
    replaceBtn.addEventListener('click', () => doCrop('replace'));
    cancelBtn.addEventListener('click', () => finish(null));
    scrim.addEventListener('click', () => finish(null));

    function finish(result) {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      scrim.classList.remove('is-open');
      modal.classList.remove('is-open');
      setTimeout(() => {
        scrim.remove();
        wrap.remove();
        if (imgUrl) URL.revokeObjectURL(imgUrl);
      }, 210);
      resolve(result);
    }
    const onKey = (e) => {
      if (e.key === 'Escape') finish(null);
    };
    const onResize = () => {
      rect = null;
      drawSel();
      updateInfo();
    };
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);

    root.appendChild(scrim);
    root.appendChild(wrap);
    requestAnimationFrame(() => {
      scrim.classList.add('is-open');
      modal.classList.add('is-open');
    });

    loadImageFromBlob(blob)
      .then(({ img: decoded, url }) => {
        nat = { w: decoded.naturalWidth, h: decoded.naturalHeight };
        imgUrl = url;
        img.src = url;
      })
      .catch((err) => {
        toast(err.message, 'err');
        finish(null);
      });
  });
}
