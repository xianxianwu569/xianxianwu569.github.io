/**
 * PDF 选页弹窗（APP_SPEC §4.2.1）
 * 上传多页 .pdf 时，先渲染低分辨率缩略图网格让用户勾选页码，
 * 确认后以 scale: 2.0 高清渲染，再经 Canvas 压缩（最长边 1600px / JPEG 0.85）返回。
 */
import { h } from '../core/dom.js';
import { openPdf, renderPdfPage } from '../core/pdf.js';
import { compressCanvas } from '../core/image-utils.js';
import { icon } from './icons.js';
import { toast } from './toast.js';

const THUMB_SCALE = 0.35;
const HIRES_SCALE = 2.0;

/**
 * @returns {Promise<Array<{blob:Blob, name:string, page:number, size:number}>|null>} 取消返回 null
 */
export function openPdfPicker(file) {
  return new Promise((resolve) => {
    const root = document.getElementById('overlay-root') || document.body;
    const selected = new Set();
    const cells = new Map();
    let pdfDoc = null;
    let closed = false;

    const statusEl = h('div', { className: 'pdfp-status' }, '正在读取 PDF…');
    const grid = h('div', { className: 'pdfp-grid', 'aria-label': 'PDF 页面缩略图' });
    const countEl = h('span', { className: 'pdfp-count' }, '已选 0 页');
    const confirmBtn = h('button', { type: 'button', className: 'btn btn-primary', disabled: true }, '导入所选页面');
    const allBtn = h('button', { type: 'button', className: 'btn btn-outline btn-sm' }, '全选');
    const clearBtn = h('button', { type: 'button', className: 'btn btn-ghost btn-sm' }, '清空');
    const cancelBtn = h('button', { type: 'button', className: 'btn btn-outline' }, '取消');

    const scrim = h('div', { className: 'scrim' });
    const modal = h(
      'div',
      { className: 'modal modal-lg pdfp', role: 'dialog', 'aria-modal': 'true', 'aria-label': '选择要解析的 PDF 页面' },
      h(
        'div',
        { className: 'modal-head' },
        h('h3', { className: 'modal-title' }, '选择要解析的页面'),
        h('button', { type: 'button', className: 'btn btn-ghost btn-icon', 'aria-label': '关闭', html: icon('close'), onClick: () => finish(null) })
      ),
      h(
        'div',
        { className: 'modal-body' },
        h('div', { className: 'pdfp-file' }, file.name),
        h('div', { className: 'pdfp-tools' }, allBtn, clearBtn, countEl),
        statusEl,
        grid
      ),
      h('div', { className: 'modal-foot' }, cancelBtn, confirmBtn)
    );
    const wrap = h('div', { className: 'modal-wrap' }, modal);

    function updateCount() {
      countEl.textContent = `已选 ${selected.size} 页`;
      confirmBtn.disabled = selected.size === 0;
      confirmBtn.textContent = selected.size ? `导入所选 ${selected.size} 页（高清渲染）` : '导入所选页面';
    }

    function toggle(pageNo, force) {
      const on = force !== undefined ? force : !selected.has(pageNo);
      if (on) selected.add(pageNo);
      else selected.delete(pageNo);
      const cell = cells.get(pageNo);
      if (cell) {
        cell.classList.toggle('is-on', on);
        cell.setAttribute('aria-pressed', String(on));
      }
      updateCount();
    }

    function finish(result) {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      scrim.classList.remove('is-open');
      modal.classList.remove('is-open');
      setTimeout(() => {
        scrim.remove();
        wrap.remove();
        pdfDoc?.destroy?.();
      }, 210);
      resolve(result);
    }

    const onKey = (e) => {
      if (e.key === 'Escape') finish(null);
    };

    allBtn.addEventListener('click', () => cells.forEach((_, p) => toggle(p, true)));
    clearBtn.addEventListener('click', () => cells.forEach((_, p) => toggle(p, false)));
    cancelBtn.addEventListener('click', () => finish(null));
    scrim.addEventListener('click', () => finish(null));
    document.addEventListener('keydown', onKey);

    confirmBtn.addEventListener('click', async () => {
      if (!pdfDoc || selected.size === 0) return;
      const pages = Array.from(selected).sort((a, b) => a - b);
      confirmBtn.disabled = true;
      cancelBtn.disabled = true;
      const base = file.name.replace(/\.pdf$/i, '');
      const out = [];
      try {
        for (let i = 0; i < pages.length; i++) {
          confirmBtn.textContent = `高清渲染中 ${i + 1}/${pages.length}…`;
          const canvas = await renderPdfPage(pdfDoc, pages[i], HIRES_SCALE);
          const c = await compressCanvas(canvas);
          out.push({ blob: c.blob, size: c.size, page: pages[i], name: `${base} · 第${pages[i]}页.jpg` });
        }
        finish(out);
      } catch (err) {
        console.error('[pdf render]', err);
        toast(`页面渲染失败：${err?.message || err}`, 'err');
        confirmBtn.disabled = false;
        cancelBtn.disabled = false;
        updateCount();
      }
    });

    root.appendChild(scrim);
    root.appendChild(wrap);
    requestAnimationFrame(() => {
      scrim.classList.add('is-open');
      modal.classList.add('is-open');
    });
    updateCount();

    (async () => {
      try {
        pdfDoc = await openPdf(file);
        const n = pdfDoc.numPages;
        statusEl.textContent = `共 ${n} 页，点击缩略图勾选需要解析的页面（单页 PDF 已为你默认勾选）`;
        for (let p = 1; p <= n; p++) {
          const cell = h(
            'button',
            { type: 'button', className: 'pdfp-cell', 'aria-pressed': 'false', 'aria-label': `第 ${p} 页`, dataset: { page: p }, onClick: () => toggle(p) },
            h('div', { className: 'pdfp-thumb' }, h('span', { className: 'pdfp-loading' }, '渲染中')),
            h('div', { className: 'pdfp-label' }, `第 ${p} 页`),
            h('span', { className: 'pdfp-check', html: icon('check') })
          );
          cells.set(p, cell);
          grid.appendChild(cell);
        }
        if (n === 1) toggle(1, true);
        // 顺序渲染缩略图，避免一次性占满内存
        for (let p = 1; p <= n && !closed; p++) {
          const canvas = await renderPdfPage(pdfDoc, p, THUMB_SCALE);
          const holder = cells.get(p)?.querySelector('.pdfp-thumb');
          if (holder) {
            holder.innerHTML = '';
            holder.appendChild(canvas);
          }
        }
      } catch (err) {
        console.error('[pdf open]', err);
        statusEl.textContent = `PDF 解析失败：${err?.message || err}`;
        statusEl.classList.add('is-err');
      }
    })();
  });
}
