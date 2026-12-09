/**
 * 强制重渲染当前路由视图。
 *
 * 撤销 / 重置后数据已变，但 hash 没变 → 路由器的 hashchange 不会触发。
 * 这里手动派发一次 hashchange，复用路由器既有的「cleanup → 重新渲染」流程，
 * 不需要改动 router.js，也不会引入第二套刷新机制。
 */
export function refreshCurrentView() {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } catch {
    window.dispatchEvent(new Event('hashchange'));
  }
}
