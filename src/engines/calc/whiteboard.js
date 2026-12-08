/**
 * 动态「我的审题白板」（APP_SPEC §5.2.1）
 * - 三栏标题随 meta.domain 自动切换
 * - 审题区答对一题，极简物理标签实时飞入点亮
 * - 右上角带「隐藏已标 / 显示已标」开关
 */
import { h } from '../../core/dom.js';
import { getDomainConfig } from '../../core/schema.js';
import { renderRichText } from '../../core/tex.js';
import { collectWhiteboardTags, collectTrainingNodeCount } from './whiteboard-data.js';

export function createWhiteboard(problemData, { initialSolvedIds = [] } = {}) {
  const domainCfg = getDomainConfig(problemData.meta.domain);
  const cols = domainCfg.whiteboardCols;
  const colKeys = cols.map((c) => c.key);
  const fallbackCol = colKeys[0] || 'object';

  // 汇总全部应点亮的标签：
  // 主白板数组（problem.whiteboard / boardItems / clues）+ 审题训练节点反推
  // （whiteboardTag / boardTag / unlockTags / highlights），保证总数与训练节点一致
  const allTags = collectWhiteboardTags(problemData, colKeys).map((t) => ({
    qid: t.qid,
    column: t.column || fallbackCol,
    label: t.label,
    // 占位标签（缺列兜底）只占位显示，不参与点亮
    placeholder: Boolean(t.placeholder),
    // 是否来自审题训练节点：false 表示题目自带，无节点可解锁 → 直接视为已点亮
    fromAudit: t.fromAudit !== false,
  }));

  // 兜底：若仍无任何标签（AI 未给白板数据），按训练节点数生成占位，
  // 避免出现「已点亮 0/0」这种误导性的空状态
  if (!allTags.length) {
    const nodeCount = collectTrainingNodeCount(problemData);
    if (nodeCount > 0) {
      for (let i = 0; i < nodeCount; i++) {
        allTags.push({
          qid: `wb-fallback-${i}`,
          column: fallbackCol,
          label: `审题要点 ${i + 1}`,
          placeholder: true,
        });
      }
    }
  }

  // 可点亮的标签（占位标签排除在计数与点亮之外）
  const litTags = allTags.filter((t) => !t.placeholder);
  // 题目自带的白板数据（主白板数组 / readingTraining）没有对应的审题节点可解锁，
  // 应当直接视为已点亮，否则永远点不亮、进度永远为 0。
  const preLitQids = new Set(
    allTags.filter((t) => !t.placeholder && !t.fromAudit).map((t) => t.qid)
  );

  const slotMap = new Map();
  const litSet = new Set([...initialSolvedIds, ...preLitQids]);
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
              className: `wb-slot${lit ? ' is-lit' : ''}${t.placeholder ? ' is-placeholder' : ''}`,
              html: lit ? renderRichText(t.label) : '&nbsp;',
              title: t.placeholder ? '该栏暂无白板数据（待 AI 补全）' : '',
            });
            // 同一题可能派生多个标签（unlockTags / highlights），槽位要按 qid 聚合成数组
            // 占位标签不进 slotMap，答题不会点亮它
            if (!t.placeholder) {
              const list = slotMap.get(t.qid) || [];
              list.push({ el: slot, label: t.label });
              slotMap.set(t.qid, list);
            }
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
    // 进度按「已点亮的标签数 / 可点亮标签总数」计，占位标签不计入
    const total = litTags.length;
    const litCount = litTags.filter((t) => litSet.has(t.qid)).length;
    progressSpan.textContent = `已点亮 ${litCount}/${total}`;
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
    const entries = slotMap.get(qid);
    if (!entries || !entries.length || litSet.has(qid)) return;
    litSet.add(qid);
    updateProgress();

    const applyLit = () => {
      for (const entry of entries) {
        entry.el.innerHTML = renderRichText(entry.label);
        entry.el.classList.add('is-lit');
      }
    };

    // 若桌面可见起点和终点且未开启减少动画，则执行飞入动效
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (sourceEl && !reduced) {
      const from = sourceEl.getBoundingClientRect();
      const to = entries[0].el.getBoundingClientRect();
      if (to.width > 0 && to.height > 0 && to.top >= -40 && to.top <= window.innerHeight + 40) {
        const flyer = h('div', { className: 'wb-flyer', html: renderRichText(entries[0].label) });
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
      for (const t of litTags) {
        if (!litSet.has(t.qid)) {
          litSet.add(t.qid);
          const entries = slotMap.get(t.qid) || [];
          for (const entry of entries) {
            entry.el.innerHTML = renderRichText(entry.label);
            entry.el.classList.add('is-lit');
          }
        }
      }
      updateProgress();
    },
    reset() {
      litSet.clear();
      for (const [, entries] of slotMap.entries()) {
        for (const entry of entries) {
          entry.el.classList.remove('is-lit');
          entry.el.innerHTML = '&nbsp;';
        }
      }
      updateProgress();
    },
  };
}
