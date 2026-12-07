/**
 * 动态生长的「我的简图」组件（画简图 / 查物体 / 标几何 / 看接触 联动）
 * - 学生在审题训练中每答对一问，对应图层（结构骨架 shape 或物理标注 mark）平滑描边/淡入画在简图上
 * - 右上角支持「隐藏标记 / 显示标记」（仅隐藏 mark 标注层，保留 shape 简图骨架）
 * - 底部带已画进度条，直观展示简图从空白草稿逐步生长到完整标注图的过程
 */
import { h } from '../../core/dom.js';
import { sanitizeSVG } from '../../visual/svg-sanitize.js';
import { renderRichText } from '../../core/tex.js';
import { openLightbox } from '../../components/lightbox.js';
import { icon } from '../../components/icons.js';

export function createSketchBoard(problemData, { initialUnlocked = [] } = {}) {
  const sketch = problemData.calculation?.sketch || null;
  const layers = Array.isArray(sketch?.layers) ? sketch.layers : [];
  const unlocked = new Set(initialUnlocked);
  let hideMarks = false;
  let showAllPreview = false;

  const toggleMarksBtn = h(
    'button',
    {
      type: 'button',
      className: 'link-btn',
      'data-testid': 'sketch-toggle-marks',
      onClick: () => {
        hideMarks = !hideMarks;
        wrap.classList.toggle('hide-marks', hideMarks);
        toggleMarksBtn.textContent = hideMarks ? '显示标记' : '隐藏标记';
      },
    },
    '隐藏标记'
  );

  const previewAllBtn = h(
    'button',
    {
      type: 'button',
      className: 'link-btn',
      'data-testid': 'sketch-preview-all',
      title: '切换查看全部已画图层或仅当前已解锁进度',
      onClick: () => {
        showAllPreview = !showAllPreview;
        previewAllBtn.textContent = showAllPreview ? '回到当前进度' : '预览完整简图';
        syncLayers();
      },
    },
    '预览完整简图'
  );

  const stage = h('div', { className: 'sketch-stage', 'data-testid': 'sketch-stage' });
  const barFill = h('div', { className: 'sketch-bar-fill' });
  const statusText = h('span', { className: 'sketch-status', 'data-testid': 'sketch-status' });
  const fallbackTags = h('div', { className: 'sketch-fallback-tags' });

  const layerNodeMap = new Map();

  if (layers.length > 0) {
    const vb = sketch.viewBox || '0 0 440 220';
    const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}">
      <rect width="100%" height="100%" fill="#FCFBF8"/>
      ${sketch.baseSvg || ''}
      ${layers
        .map(
          (l) =>
            `<g class="sk-layer sk-${l.kind === 'mark' ? 'mark' : 'shape'}" data-layer-id="${l.id}">${l.svg || ''}</g>`
        )
        .join('')}
    </svg>`;
    const clean = sanitizeSVG(rawSvg);
    if (clean) {
      stage.innerHTML = clean;
      stage.querySelectorAll('.sk-layer').forEach((g) => {
        const id = g.getAttribute('data-layer-id');
        if (id) layerNodeMap.set(id, g);
      });
      stage.title = '点击放大查看我的简图';
      stage.style.cursor = 'zoom-in';
      stage.addEventListener('click', () => {
        const svgEl = stage.querySelector('svg');
        if (svgEl) openLightbox({ title: `${problemData.meta.title} · 我的简图`, svgHtml: svgEl.outerHTML });
      });
    }
  } else if (problemData.problem?.figure?.type === 'svg') {
    // 兼容未提供分层 sketch.layers 的外部题目：以原题图为底图 + 动态标注胶囊
    const clean = sanitizeSVG(problemData.problem.figure.svg);
    if (clean) stage.innerHTML = clean;
    stage.appendChild(fallbackTags);
  } else {
    stage.appendChild(h('p', { className: 'muted', style: { padding: '24px', textAlign: 'center', fontSize: '13.5px' } }, '完成审题步骤后，这里会逐步亮出本题的物理图景与关键标注。'));
  }

  function syncLayers(newlyAdded = []) {
    const total = layers.length;
    if (total > 0) {
      let visibleCount = 0;
      for (const l of layers) {
        const node = layerNodeMap.get(l.id);
        if (!node) continue;
        const on = showAllPreview || unlocked.has(l.id);
        node.classList.toggle('is-on', on);
        if (newlyAdded.includes(l.id)) {
          node.classList.remove('is-just-drawn');
          void node.getBoundingClientRect();
          node.classList.add('is-just-drawn');
        }
        if (unlocked.has(l.id)) visibleCount++;
      }
      const pct = Math.round(((showAllPreview ? total : visibleCount) / total) * 100);
      barFill.style.width = `${pct}%`;
      if (showAllPreview) {
        statusText.textContent = `完整简图预览（共 ${total} 层，当前审题已画 ${visibleCount}/${total} 层）`;
      } else if (visibleCount === 0) {
        statusText.textContent = '简图草稿待绘制 · 答对上方一问，立刻画出一层';
      } else if (visibleCount < total) {
        const last = layers.filter((l) => unlocked.has(l.id)).slice(-1)[0];
        statusText.textContent = `已画出 ${visibleCount}/${total} 层 · 最新：${last?.label || ''}`;
      } else {
        statusText.textContent = `✓ 简图已完整绘成（${total}/${total} 层）`;
      }
    } else {
      barFill.style.width = unlocked.size ? '100%' : '15%';
      statusText.textContent = unlocked.size ? `已标出 ${unlocked.size} 项关键信息` : '作答上方审题步骤以点亮标注';
    }
  }

  const wrap = h(
    'div',
    { className: 'sketch-card', 'data-testid': 'my-sketch' },
    h(
      'div',
      { className: 'sketch-head' },
      h('h3', { className: 'sketch-title' }, '我的简图'),
      h('div', { className: 'row', style: { gap: '2px' } }, previewAllBtn, toggleMarksBtn)
    ),
    stage,
    h(
      'div',
      { className: 'sketch-foot' },
      h('div', { className: 'sketch-bar' }, barFill),
      statusText
    )
  );

  syncLayers();

  return {
    el: wrap,
    unlock(ids = [], labelText = '') {
      const added = [];
      for (const id of ids) {
        if (!unlocked.has(id)) {
          unlocked.add(id);
          added.push(id);
        }
      }
      if (layers.length === 0 && labelText) {
        fallbackTags.appendChild(h('span', { className: 'pill pill-pine fade-up', html: renderRichText(labelText) }));
      }
      if (added.length) {
        showAllPreview = false;
        previewAllBtn.textContent = '预览完整简图';
      }
      syncLayers(added);
    },
    reset() {
      unlocked.clear();
      showAllPreview = false;
      previewAllBtn.textContent = '预览完整简图';
      fallbackTags.innerHTML = '';
      syncLayers();
    },
    getUnlocked() {
      return Array.from(unlocked);
    },
  };
}
