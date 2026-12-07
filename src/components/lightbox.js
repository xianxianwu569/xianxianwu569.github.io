/**
 * 原题图 / 矢量图全屏缩放灯箱（APP_SPEC §5.1）
 */
import { h } from '../core/dom.js';
import { icon } from './icons.js';

export function openLightbox({ title = '原图放大查看', node = null, imgSrc = null, svgHtml = null } = {}) {
  const root = document.getElementById('overlay-root') || document.body;
  let scale = 1;

  const content = h('div', { className: 'lightbox-content' });
  if (imgSrc) {
    content.appendChild(h('img', { src: imgSrc, alt: title }));
  } else if (svgHtml) {
    content.innerHTML = svgHtml;
  } else if (node) {
    content.appendChild(node.cloneNode(true));
  }

  const zoomLabel = h('span', { className: 'muted', style: { color: '#D4DCD7', fontSize: '12.5px' } }, '100%');
  const applyScale = () => {
    content.style.transform = `scale(${scale})`;
    zoomLabel.textContent = `${Math.round(scale * 100)}%`;
  };

  const box = h(
    'div',
    { className: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h(
      'div',
      { className: 'lightbox-bar' },
      h('span', null, title),
      h(
        'div',
        { className: 'row' },
        zoomLabel,
        h('button', { type: 'button', className: 'btn btn-sm', onClick: () => { scale = Math.max(0.6, +(scale - 0.25).toFixed(2)); applyScale(); } }, '缩小'),
        h('button', { type: 'button', className: 'btn btn-sm', onClick: () => { scale = 1; applyScale(); } }, '还原'),
        h('button', { type: 'button', className: 'btn btn-sm', onClick: () => { scale = Math.min(2.5, +(scale + 0.25).toFixed(2)); applyScale(); } }, '放大'),
        h('button', { type: 'button', className: 'btn btn-icon', 'aria-label': '关闭放大查看', html: icon('close'), onClick: close })
      )
    ),
    h(
      'div',
      {
        className: 'lightbox-stage',
        onClick: (e) => {
          if (e.target === e.currentTarget) close();
        },
      },
      content
    )
  );

  const onKey = (e) => {
    if (e.key === 'Escape') close();
    if (e.key === '+' || e.key === '=') { scale = Math.min(2.5, +(scale + 0.25).toFixed(2)); applyScale(); }
    if (e.key === '-') { scale = Math.max(0.6, +(scale - 0.25).toFixed(2)); applyScale(); }
  };

  function close() {
    document.removeEventListener('keydown', onKey);
    box.classList.remove('is-open');
    setTimeout(() => box.remove(), 210);
  }

  document.addEventListener('keydown', onKey);
  root.appendChild(box);
  requestAnimationFrame(() => box.classList.add('is-open'));
}
