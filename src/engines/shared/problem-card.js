/**
 * 原题卡（APP_SPEC §5.1）
 * - 原图点击全屏缩放灯箱
 * - 语义切句 C1, C2... 支持审题命中高亮与闪烁联动
 * - 手机端可折叠对照条，桌面端默认展开
 */
import { h, stripLeadingQuestionIndex } from '../../core/dom.js';
import { renderRichText } from '../../core/tex.js';
import { sanitizeSVG } from '../../visual/svg-sanitize.js';
import { icon } from '../../components/icons.js';
import { openLightbox } from '../../components/lightbox.js';

export function createProblemCard(problemData, { originalImageUrl = null } = {}) {
  const { problem, meta } = problemData;
  const sentenceMap = new Map();

  // 原题图（支持上传原图或内置 SVG 示意）
  let figureEl = null;
  if (originalImageUrl) {
    figureEl = h(
      'div',
      {
        className: 'pc-figure',
        title: '点击全屏缩放查看原图',
        onClick: () => openLightbox({ title: `${meta.title} · 原题图`, imgSrc: originalImageUrl }),
      },
      h('img', { src: originalImageUrl, alt: '原题图' }),
      h('span', { className: 'pc-figure-hint', html: `${icon('zoomIn')}点击放大` })
    );
  } else if (problem.figure?.type === 'svg') {
    const cleanSvg = sanitizeSVG(problem.figure.svg);
    if (cleanSvg) {
      figureEl = h(
        'div',
        {
          className: 'pc-figure',
          title: '点击全屏缩放查看题图',
          onClick: () => openLightbox({ title: `${meta.title} · 原题示意`, svgHtml: cleanSvg }),
        },
        h('div', { html: cleanSvg }),
        h('span', { className: 'pc-figure-hint', html: `${icon('zoomIn')}点击放大` })
      );
    }
  }

  // 语义切句
  const sentNodes = (problem.sentences || []).map((s) => {
    const span = h(
      'span',
      { className: 'sent', dataset: { sid: s.id } },
      h('sup', { className: 'sent-id' }, s.id),
      // 电子书/真题录入会保留原文题号（如「12. 已知…」），此处去掉避免与 sent-id 重复
      h('span', { html: renderRichText(stripLeadingQuestionIndex(s.text)) })
    );
    sentenceMap.set(s.id, span);
    return span;
  });

  // 小问（计算大题）
  const subQEl = (problem.subQuestions || []).length
    ? h(
        'div',
        { className: 'pc-subq' },
        ...problem.subQuestions.map((q, idx) =>
          h(
            'div',
            null,
            h('b', null, `(${idx + 1})`),
            // 文本可能自带题号（如「(1) 求速度」），去掉以免与左侧编号重复
            h('span', { html: renderRichText(stripLeadingQuestionIndex(q.text)) })
          )
        )
      )
    : null;

  // 选项（选择题）
  const optsEl = (problem.options || []).length
    ? h(
        'div',
        { className: 'pc-opts' },
        ...problem.options.map((opt) =>
          h(
            'div',
            null,
            h('b', null, `${opt.key}.`),
            h('span', { html: renderRichText(opt.text) })
          )
        )
      )
    : null;

  const details = h(
    'details',
    { className: 'card problem-card', open: true },
    h(
      'summary',
      { className: 'pc-head' },
      h(
        'span',
        { className: 'pc-head-title' },
        '原题与语义切句',
        h('span', { className: 'pill', style: { fontSize: '11.5px', height: '22px' } }, `${(problem.sentences || []).length} 句`)
      ),
      h('span', { className: 'pc-chevron', html: icon('chevronDown') })
    ),
    h(
      'div',
      { className: 'pc-body' },
      figureEl,
      h('div', { className: 'pc-text' }, ...sentNodes),
      subQEl,
      optsEl
    )
  );

  return {
    el: details,
    highlightSentences(ids = [], { flash = false } = {}) {
      for (const id of ids) {
        const node = sentenceMap.get(id);
        if (!node) continue;
        node.classList.add('is-hit');
        if (flash) {
          node.classList.remove('is-flash');
          void node.offsetWidth;
          node.classList.add('is-flash');
          if (!details.open) details.open = true;
        }
      }
    },
    getSentenceText(id) {
      return (problem.sentences || []).find((s) => s.id === id)?.text || '';
    },
  };
}
