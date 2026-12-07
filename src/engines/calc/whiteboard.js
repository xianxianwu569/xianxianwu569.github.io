/**
 * 动态「我的审题白板」（APP_SPEC §5.2.1）
 * - 三栏标题随 meta.domain 自动切换
 * - 审题区答对一题，极简物理标签实时飞入点亮
 * - 右上角带「隐藏已标 / 显示已标」开关
 */
import { h } from '../../core/dom.js';
import { getDomainConfig } from '../../core/schema.js';
import { renderRichText } from '../../core/tex.js';

export function createWhiteboard(problemData, { initialSolvedIds = [] } = {}) {
  const domainCfg = getDomainConfig(problemData.meta.domain);
  const cols = domainCfg.whiteboardCols;

  // 收集审题中所有挂有 whiteboardTag 的条目（若当前领域为 2 栏白板，未命中的列名自动落入首栏）
  const colKeys = new Set(cols.map((c) => c.key));
  const fallbackCol = cols[0]?.key || 'object';
  const allTags = [];
  for (const stepObj of problemData.calculation?.audit || []) {
    for (const q of stepObj.questions || []) {
      if (q.whiteboardTag && q.whiteboardTag.label) {
        const rawCol = q.whiteboardTag.column || fallbackCol;
        allTags.push({
          qid: q.id,
          column: colKeys.has(rawCol) ? rawCol : fallbackCol,
          label: q.whiteboardTag.label,
        });
      }
    }
  }

  const slotMap = new Map();
  const litSet = new Set(initialSolvedIds);
  let hideLit = false;

  const progressSpan = h('span', { className: 'wb-progress' });
  const toggleBtn = h(
    'button',
    {
      type: 'button',
      className: 'link-btn',
      onClick: () => {
        hideLit = !hideLit;
        card.classList.toggle('hide-lit', hideLit);
        toggleBtn.textContent = hideLit ? '显示已标' : '隐藏已标';
      },
    },
    '隐藏已标'
  );

  const colEls = cols.map((col) => {
    const items = allTags.filter((t) => t.column === col.key);
    const slotWrap = h(
      'div',
      { className: 'wb-slots' },
      ...(items.length
        ? items.map((t) => {
            const lit = litSet.has(t.qid);
            const slot = h('div', {
              className: `wb-slot${lit ? ' is-lit' : ''}`,
              html: lit ? renderRichText(t.label) : '&nbsp;',
            });
            slotMap.set(t.qid, { el: slot, label: t.label });
            return slot;
          })
        : [h('div', { className: 'wb-slot' }, '')])
    );
    return h(
      'div',
      { className: 'wb-col' },
      h('div', { className: 'wb-col-title' }, h('i', { 'aria-hidden': 'true' }), col.label),
      slotWrap
    );
  });

  function updateProgress() {
    const litCount = allTags.filter((t) => litSet.has(t.qid)).length;
    progressSpan.textContent = `已点亮 ${litCount}/${allTags.length}`;
  }

  const card = h(
    'section',
    { className: 'card whiteboard' },
    h(
      'div',
      { className: 'wb-head' },
      h('h3', { className: 'wb-title' }, '我的审题白板', progressSpan),
      toggleBtn
    ),
    h('div', { className: 'wb-cols', style: { gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` } }, ...colEls)
  );

  updateProgress();

  function flyAndLight(qid, sourceEl = null) {
    const entry = slotMap.get(qid);
    if (!entry || litSet.has(qid)) return;
    litSet.add(qid);
    updateProgress();

    const applyLit = () => {
      entry.el.innerHTML = renderRichText(entry.label);
      entry.el.classList.add('is-lit');
    };

    // 若桌面可见起点和终点且未开启减少动画，则执行飞入动效
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (sourceEl && !reduced) {
      const from = sourceEl.getBoundingClientRect();
      const to = entry.el.getBoundingClientRect();
      if (to.width > 0 && to.height > 0 && to.top >= -40 && to.top <= window.innerHeight + 40) {
        const flyer = h('div', { className: 'wb-flyer', html: renderRichText(entry.label) });
        flyer.style.left = `${from.left + 12}px`;
        flyer.style.top = `${from.top + 8}px`;
        document.body.appendChild(flyer);
        requestAnimationFrame(() => {
          flyer.style.transition = 'transform .48s cubic-bezier(.2,.8,.2,1), opacity .48s ease';
          flyer.style.transform = `translate(${to.left - from.left - 12}px, ${to.top - from.top - 8}px) scale(.92)`;
          flyer.style.opacity = '0.2';
        });
        setTimeout(() => {
          flyer.remove();
          applyLit();
        }, 460);
        return;
      }
    }
    applyLit();
  }

  return {
    el: card,
    light(qid, sourceEl) {
      flyAndLight(qid, sourceEl);
    },
    lightAll() {
      for (const t of allTags) {
        if (!litSet.has(t.qid)) {
          litSet.add(t.qid);
          const entry = slotMap.get(t.qid);
          if (entry) {
            entry.el.innerHTML = renderRichText(entry.label);
            entry.el.classList.add('is-lit');
          }
        }
      }
      updateProgress();
    },
    reset() {
      litSet.clear();
      for (const [, entry] of slotMap.entries()) {
        entry.el.classList.remove('is-lit');
        entry.el.innerHTML = '&nbsp;';
      }
      updateProgress();
    },
  };
}
