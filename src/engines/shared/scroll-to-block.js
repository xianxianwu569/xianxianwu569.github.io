/**
 * 精析页「跳到指定区块」通用助手
 *
 * 精析页真实布局（APP_SPEC §5.1）：
 * - .learn-grid 内左右两栏同页上下排列解题区块，右栏 .learn-right 本身随文档滚动；
 * - 桌面端只有左栏 .learn-left 是 sticky + overflow-y:auto 的独立滚动容器；
 * - 目标区块可能被 .is-collapsed / hidden / <details> 折叠，必须先展开再测量位置。
 *
 * 因此不能只依赖 scrollIntoView：这里优先找到真正可滚动的祖先容器，
 * 计算目标相对该容器的偏移量后 smooth scrollTo，让标题落到可视区域顶部。
 */
const INNER_OFFSET = 8; // 内部滚动容器顶部留白
const TAB_FALLBACK_GAP = 10; // 文档滚动时给 sticky 顶栏留出的额外间距

function hasClass(el, cls) {
  return typeof el?.classList?.contains === 'function' && el.classList.contains(cls);
}

/** 展开目标及其祖先上的折叠态（is-collapsed / hidden / details / display:none） */
export function ensureBlockExpanded(target) {
  if (!target) return;
  const chain = [];
  let node = target;
  while (node) {
    chain.push(node);
    node = node.parentElement;
  }
  for (const el of chain) {
    if (hasClass(el, 'is-collapsed')) el.classList.remove('is-collapsed');
    if (typeof el.hasAttribute === 'function' && el.hasAttribute('hidden') && typeof el.removeAttribute === 'function') {
      el.removeAttribute('hidden');
    }
    if (el.tagName === 'DETAILS' && el.open === false) el.open = true;
    if (typeof getComputedStyle === 'function' && el.style && getComputedStyle(el).display === 'none') {
      el.style.display = '';
    }
  }
  // 目标区块内部若还藏着未展开的 details / 折叠子面板，也要一并展开后再测量
  if (typeof target.querySelectorAll === 'function') {
    for (const sel of ['details', '.is-collapsed', '.block-body']) {
      for (const el of target.querySelectorAll(sel)) {
        if (el.tagName === 'DETAILS' && el.open === false) el.open = true;
        if (hasClass(el, 'is-collapsed')) el.classList.remove('is-collapsed');
        if (typeof getComputedStyle === 'function' && el.style && getComputedStyle(el).display === 'none') {
          el.style.display = '';
        }
      }
    }
  }
}

/** 找到真正承担纵向滚动的祖先容器（而不是想当然地滚动 window） */
export function findScrollContainer(target) {
  if (typeof getComputedStyle !== 'function' || typeof document === 'undefined' || !document.body) return null;
  let node = target?.parentElement;
  while (node && node !== document.body) {
    let overflowY = '';
    try {
      overflowY = getComputedStyle(node).overflowY || '';
    } catch {
      overflowY = '';
    }
    if (/auto|scroll|overlay/.test(overflowY) && node.scrollHeight > node.clientHeight + 1) return node;
    node = node.parentElement;
  }
  return null;
}

function topbarOffset() {
  if (typeof getComputedStyle !== 'function' || typeof document === 'undefined' || !document.documentElement) {
    return TAB_FALLBACK_GAP;
  }
  try {
    const css = getComputedStyle(document.documentElement);
    const raw = typeof css.getPropertyValue === 'function' ? css.getPropertyValue('--topbar-h') : '';
    const px = parseFloat(String(raw).trim());
    return (Number.isFinite(px) ? px : 0) + TAB_FALLBACK_GAP;
  } catch {
    return TAB_FALLBACK_GAP;
  }
}

/** 落点闪烁提示：让视线明确知道跳到了哪里，动画结束或超时后自动清理 */
export function flashBlock(target) {
  if (!target?.classList) return;
  target.classList.add('jump-flash');
  const done = () => target.classList.remove('jump-flash');
  if (typeof target.addEventListener === 'function') {
    target.addEventListener('animationend', done, { once: true });
  }
  if (typeof setTimeout === 'function') {
    const timer = setTimeout(done, 1500);
    if (typeof timer?.unref === 'function') timer.unref();
  }
}

/**
 * 定位到目标区块并平滑滚动。
 * @returns {boolean} 是否成功定位
 */
export function jumpToBlock(target) {
  if (!target) return false;
  ensureBlockExpanded(target);

  const container = findScrollContainer(target);
  const canMeasure = typeof target.getBoundingClientRect === 'function';
  if (container && typeof container.scrollTo === 'function' && canMeasure) {
    const targetRect = target.getBoundingClientRect();
    const containerRect = typeof container.getBoundingClientRect === 'function'
      ? container.getBoundingClientRect()
      : { top: 0 };
    const top = Math.max(
      0,
      (container.scrollTop || 0) + (targetRect.top || 0) - (containerRect.top || 0) - INNER_OFFSET
    );
    container.scrollTo({ top, behavior: 'smooth' });
  } else if (
    typeof window !== 'undefined' && typeof window.scrollTo === 'function' &&
    typeof document !== 'undefined' && document.scrollingElement && canMeasure
  ) {
    const doc = document.scrollingElement;
    const top = Math.max(
      0,
      (doc.scrollTop || window.pageYOffset || 0) + (target.getBoundingClientRect().top || 0) - topbarOffset()
    );
    window.scrollTo({ top, behavior: 'smooth' });
  } else if (typeof target.scrollIntoView === 'function') {
    // 极简 DOM / 老浏览器兜底，保持既有行为
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  flashBlock(target);
  return true;
}
