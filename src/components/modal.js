/**
 * 通用弹窗组件
 */
import { h } from '../core/dom.js';
import { icon } from './icons.js';

export function openModal({ title = '', body = null, actions = [], large = false, onClose = null } = {}) {
  const root = document.getElementById('overlay-root') || document.body;

  const scrim = h('div', { className: 'scrim' });
  const closeBtn = h('button', {
    type: 'button',
    className: 'btn btn-ghost btn-icon',
    'aria-label': '关闭弹窗',
    html: icon('close'),
  });

  const modal = h(
    'div',
    { className: `modal${large ? ' modal-lg' : ''}`, role: 'dialog', 'aria-modal': 'true' },
    h(
      'div',
      { className: 'modal-head' },
      h('h3', { className: 'modal-title' }, title),
      closeBtn
    ),
    h('div', { className: 'modal-body' }, body),
    actions.length
      ? h(
          'div',
          { className: 'modal-foot' },
          ...actions.map((act) =>
            h(
              'button',
              {
                type: 'button',
                className: `btn ${act.variant || 'btn-outline'}`,
                onClick: () => {
                  const res = act.onClick?.(close);
                  if (res !== false && act.autoClose !== false) close();
                },
              },
              act.label
            )
          )
        )
      : null
  );

  const wrap = h('div', { className: 'modal-wrap' }, modal);

  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };

  function close() {
    document.removeEventListener('keydown', onKey);
    scrim.classList.remove('is-open');
    modal.classList.remove('is-open');
    setTimeout(() => {
      scrim.remove();
      wrap.remove();
      onClose?.();
    }, 210);
  }

  scrim.addEventListener('click', close);
  closeBtn.addEventListener('click', close);
  document.addEventListener('keydown', onKey);

  root.appendChild(scrim);
  root.appendChild(wrap);
  requestAnimationFrame(() => {
    scrim.classList.add('is-open');
    modal.classList.add('is-open');
  });

  return { close, modal };
}
