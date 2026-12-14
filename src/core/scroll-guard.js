/**
 * 滚动位置守护（Scroll Guard）
 *
 * 背景：错题详情页「逐行遮罩接力揭晓」与训练台「卡壳放开一行线索」在点击后为重绘视图，
 * 会 `clear()` 掉承载大量内容的宿主节点。文档高度在重绘瞬间塌陷，浏览器会把 scrollTop
 * 夹到 0（或文档末尾），于是用户每点开一行线索都要重新往下滑。
 *
 * 本模块提供不依赖具体业务的三件事：
 * - `captureScrollState()`：快照 window 滚动坐标 + 所有外层滚动容器的 scrollTop/scrollLeft；
 * - `restoreScrollState()`：把快照**无动画**写回（`behavior: 'instant'`），绝不 `scrollTo(0, 0)`；
 * - `preserveScroll()`：包裹一次重绘，前后自动快照 / 回位，并在下一帧再兜一次（防异步布局回流）。
 *
 * 纯函数设计：window / document / requestAnimationFrame 均可注入，便于 Node 单测。
 */

/** 需要一并守护的外层滚动容器选择器（命中即纳入快照） */
export const SCROLL_CONTAINER_SELECTORS = Object.freeze([
  'main',
  '.app-main',
  '.app-shell',
  '.main-scroll',
  '.page-scroll',
  '.detail-scroll',
  '.lib-scroll',
  '.modal',
  '.modal-body',
  '.qc-modal-body',
]);

function resolveWin(win) {
  if (win) return win;
  return typeof window !== 'undefined' ? window : null;
}

function resolveDoc(doc, win) {
  if (doc) return doc;
  if (win && win.document) return win.document;
  return typeof document !== 'undefined' ? document : null;
}

function readScrollY(win) {
  const y = Number(win?.scrollY ?? win?.pageYOffset ?? 0);
  return Number.isFinite(y) ? y : 0;
}

function readScrollX(win) {
  const x = Number(win?.scrollX ?? win?.pageXOffset ?? 0);
  return Number.isFinite(x) ? x : 0;
}

/**
 * 快照当前滚动坐标。
 * @param {Window|object} [win]
 * @param {Document|object} [doc]
 * @returns {{y:number, x:number, containers:Array<{el:object, top:number, left:number}>}}
 */
export function captureScrollState(win, doc) {
  const w = resolveWin(win);
  const d = resolveDoc(doc, w);
  const containers = [];
  const seen = new Set();
  const push = (el) => {
    if (!el || seen.has(el)) return;
    if (typeof el.scrollTop !== 'number') return;
    seen.add(el);
    containers.push({ el, top: el.scrollTop, left: typeof el.scrollLeft === 'number' ? el.scrollLeft : 0 });
  };

  if (d) {
    push(d.scrollingElement);
    push(d.documentElement);
    push(d.body);
    for (const sel of SCROLL_CONTAINER_SELECTORS) {
      let found = null;
      try {
        found = typeof d.querySelectorAll === 'function' ? d.querySelectorAll(sel) : null;
      } catch {
        found = null;
      }
      if (!found) continue;
      for (const el of found) push(el);
    }
  }

  return { y: w ? readScrollY(w) : 0, x: w ? readScrollX(w) : 0, containers };
}

/**
 * 把快照无动画写回。
 * @returns {boolean} 是否真的发生了回位（用于 UI 调试/测试）
 */
export function restoreScrollState(state, win, doc) {
  if (!state) return false;
  const w = resolveWin(win);
  const d = resolveDoc(doc, w);
  let changed = false;

  for (const item of state.containers || []) {
    const el = item?.el;
    if (!el) continue;
    if (Math.abs((el.scrollTop || 0) - item.top) > 1) {
      el.scrollTop = item.top;
      changed = true;
    }
    if (item.left && Math.abs((el.scrollLeft || 0) - item.left) > 1) {
      el.scrollLeft = item.left;
      changed = true;
    }
  }

  if (w && typeof w.scrollTo === 'function') {
    if (Math.abs(readScrollY(w) - state.y) > 1) {
      try {
        // behavior: 'instant' —— 明确要求无动画，避免平滑滚动把用户"带"回去
        w.scrollTo({ top: state.y, left: state.x || 0, behavior: 'instant' });
      } catch {
        // 极老浏览器不认 ScrollBehavior 枚举时退回两参数签名
        w.scrollTo(state.x || 0, state.y);
      }
      changed = true;
    }
  }

  return changed;
}

/**
 * 包裹一次可能引起滚动跳顶的重绘：
 * 重绘前快照 → 重绘 → 立即无动画回位 → 下一帧再兜一次（防异步布局回流）。
 *
 * @param {() => void} mutate 实际重绘动作
 * @param {{win?: object, doc?: object, raf?: (cb:Function)=>any}} [options]
 * @returns {object|null} 本次使用的滚动快照
 */
export function preserveScroll(mutate, options = {}) {
  const w = resolveWin(options.win);
  const d = resolveDoc(options.doc, w);
  const state = captureScrollState(w, d);

  try {
    if (typeof mutate === 'function') mutate();
  } finally {
    restoreScrollState(state, w, d);
    const raf =
      typeof options.raf === 'function'
        ? options.raf
        : w && typeof w.requestAnimationFrame === 'function'
          ? w.requestAnimationFrame.bind(w)
          : null;
    if (raf) {
      raf(() => {
        restoreScrollState(state, w, d);
      });
    }
  }

  return state;
}
