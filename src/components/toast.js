/**
 * 顶部轻量 Toast 通知
 */
import { h } from '../core/dom.js';

let stackEl = null;

function ensureStack() {
  if (!stackEl || !stackEl.isConnected) {
    const root = document.getElementById('overlay-root') || document.body;
    stackEl = h('div', { className: 'toast-stack', role: 'status', 'aria-live': 'polite' });
    root.appendChild(stackEl);
  }
  return stackEl;
}

export function toast(message, type = 'info', duration = 2800) {
  const stack = ensureStack();
  const cls = ['toast', type === 'ok' ? 'is-ok' : '', type === 'err' ? 'is-err' : ''].filter(Boolean).join(' ');
  const item = h('div', { className: cls }, message);
  stack.appendChild(item);

  const remove = () => {
    item.classList.add('is-leaving');
    setTimeout(() => item.remove(), 220);
  };
  const timer = setTimeout(remove, duration);
  item.addEventListener('click', () => {
    clearTimeout(timer);
    remove();
  });
}
