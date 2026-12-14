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

/**
 * 全站统一删除二次确认弹窗（清晰展示删除对象名称、墓碑防回弹说明与可选联动勾选框）
 */
export function openDeleteConfirmModal({
  title = '确认删除？',
  targetName = '',
  message = '删除后将写入云端同步墓碑，多端同步后不会回弹。此操作不可恢复。',
  checkboxLabel = '',
  checkboxDefault = true,
  confirmLabel = '确认删除',
  onConfirm = null,
} = {}) {
  let extraChecked = Boolean(checkboxDefault);
  const cb = checkboxLabel
    ? h('input', {
        type: 'checkbox',
        checked: extraChecked,
        'data-testid': 'confirm-delete-cascade-cb',
        onChange: () => {
          extraChecked = cb.checked;
        },
      })
    : null;

  const body = h(
    'div',
    { className: 'stack', style: { gap: '10px' } },
    targetName
      ? h('div', { style: { fontWeight: 700, fontSize: '14.5px', color: 'var(--ink, #1C2220)', wordBreak: 'break-word' } }, `删除对象：${targetName}`)
      : null,
    h('p', { className: 'muted', style: { fontSize: '13.5px', margin: 0, lineHeight: 1.6 } }, message),
    cb
      ? h(
          'label',
          { className: 'row', style: { gap: '8px', alignItems: 'flex-start', fontSize: '13px', cursor: 'pointer', padding: '8px 10px', borderRadius: '8px', background: 'var(--canvas, #F7F5F0)' } },
          cb,
          h('span', null, checkboxLabel)
        )
      : null
  );

  return openModal({
    title,
    body,
    actions: [
      { label: '取消', variant: 'btn-outline' },
      {
        label: confirmLabel,
        variant: 'btn-danger',
        onClick: async () => {
          await onConfirm?.({ cascadeChecked: extraChecked });
        },
      },
    ],
  });
}
