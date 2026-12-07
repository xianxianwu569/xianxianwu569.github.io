/**
 * 小题逐选项独立展开卡（APP_SPEC §6.4 + §7 按需可视化）
 */
import { h } from '../../core/dom.js';
import { renderRichText } from '../../core/tex.js';
import { normalizeErrorType } from '../../core/schema.js';
import { icon } from '../../components/icons.js';
import { renderVisual } from '../../visual/visual-router.js';
import { createNoteRefPills } from '../shared/note-refs.js';

export function createOptionCard({ opt, analysis, problemData, defaultOpen = false, onAskStep, onPersist = null, cleanups = [] }) {
  const isTrue = Boolean(analysis.verdict);
  let isOpen = defaultOpen;
  let visualMounted = false;
  const visualSlot = h('div');

  function ensureVisual() {
    if (visualMounted) return;
    visualMounted = true;
    if (analysis.visual) {
      const visEl = renderVisual(analysis.visual, {
        domain: problemData.meta.domain,
        problemTitle: problemData.meta.title,
        contextLabel: `${opt.key} 选项图示`,
        cleanups,
        onVisualChanged: (nextVis) => {
          analysis.visual = nextVis;
          onPersist?.();
        },
      });
      if (visEl) visualSlot.appendChild(visEl);
    }
  }

  const headBtn = h(
    'button',
    {
      type: 'button',
      className: 'opt-card-head',
      'aria-expanded': String(isOpen),
      onClick: () => {
        isOpen = !isOpen;
        card.classList.toggle('is-open', isOpen);
        headBtn.setAttribute('aria-expanded', String(isOpen));
        if (isOpen) ensureVisual();
      },
    },
    h('span', { className: 'opt-key' }, opt.key),
    h('span', { className: 'opt-text', html: renderRichText(opt.text) }),
    h('span', { className: `opt-verdict ${isTrue ? 'v-true' : 'v-false'}` }, isTrue ? '✓ 正确' : '✕ 错误'),
    h('span', { className: 'opt-chev', html: icon('chevronDown') })
  );

  const stepsList = h(
    'ol',
    { className: 'opt-steps' },
    ...(analysis.derivation || []).map((line) => h('li', { html: renderRichText(line) }))
  );

  const askBtn = h(
    'button',
    {
      type: 'button',
      className: 'link-btn',
      onClick: () => onAskStep?.(`选项 ${opt.key} 精讲（${isTrue ? '正确' : '错误'}项）`),
    },
    h('span', { html: icon('chat'), style: { display: 'inline-flex' } }),
    h('span', null, '追问这一步')
  );

  const footInfo = !analysis.visual
    ? h('span', { className: 'opt-nofig' }, '按需路由：本项纯逻辑/代公式直出，无需画蛇添足')
    : analysis.errorType
      ? h('span', { className: 'pill pill-err', style: { height: '24px', fontSize: '12px' } }, `易错点：${normalizeErrorType(analysis.errorType)}`)
      : h('span');

  const body = h(
    'div',
    { className: 'opt-card-body' },
    stepsList,
    createNoteRefPills(analysis.noteRefs),
    visualSlot,
    h('div', { className: 'opt-foot' }, footInfo, askBtn)
  );

  const card = h(
    'article',
    { className: `opt-card ${isTrue ? 'is-true' : 'is-false'}${isOpen ? ' is-open' : ''}` },
    headBtn,
    body
  );

  if (isOpen) ensureVisual();

  return {
    el: card,
    setOpen(flag) {
      isOpen = flag;
      card.classList.toggle('is-open', isOpen);
      headBtn.setAttribute('aria-expanded', String(isOpen));
      if (isOpen) ensureVisual();
    },
  };
}
