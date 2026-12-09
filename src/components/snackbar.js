/**
 * 底部悬浮提示条（带「撤销」动作按钮，默认 5 秒）
 *
 * 与顶部 toast 的分工：
 * - toast：单向告知，点了就消失；
 * - snackbar：必须给出可执行动作（撤销），且不能被误触点掉。
 *
 * 同一时间只保留一条（新的打卡会顶掉旧的），适配 390px 窄屏。
 */
import { h } from '../core/dom.js';

let current = null;

/**
 * @param {string} message 提示文案
 * @param {{actionLabel?: string, onAction?: Function, duration?: number, type?: 'ok'|'info'|'err'}} [opts]
 * @returns {{dismiss: Function}}
 */
export function snackbar(message, { actionLabel = null, onAction = null, duration = 5000, type = 'ok' } = {}) {
  const root = document.getElementById('overlay-root') || document.body;

  if (current) {
    try { current.remove(); } catch { /* ignore */ }
    current = null;
  }

  const actionBtn = actionLabel
    ? h('button', { type: 'button', className: 'snackbar-action', 'data-testid': 'snackbar-action' }, actionLabel)
    : null;

  const item = h(
    'div',
    {
      className: `snackbar${type === 'err' ? ' is-err' : ''}`,
      role: 'status',
      'aria-live': 'polite',
      'data-testid': 'snackbar',
    },
    h('span', { className: 'snackbar-text' }, message),
    actionBtn
  );
  root.appendChild(item);
  current = item;

  let timer = null;
  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    if (timer) clearTimeout(timer);
    item.classList.add('is-leaving');
    setTimeout(() => { try { item.remove(); } catch { /* ignore */ } }, 220);
    if (current === item) current = null;
  };

  if (actionBtn) {
    actionBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      dismiss();
      try {
        await onAction?.();
      } catch (err) {
        console.error('[snackbar action]', err);
      }
    });
  }

  timer = setTimeout(dismiss, duration);
  return { dismiss };
}
