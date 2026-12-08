/**
 * 「解题推演」模块（APP_SPEC §5.2.4）
 * - 顶栏左设三档变焦：骨架(1) | 关键转化(2) | 全部推演(3)
 * - 顶栏右设独立开关「公式批注」（仅平滑显隐下方批注，常驻方程头标条不受影响）
 * - 骨架档支持单步展开
 * - 淡琥珀左边框「临界检验卡」（检验项 → 判据推导 → 结论）
 * - 可折叠「思维追问」
 * - 每步右上角配「追问这一步」入口
 * - 推演末尾附带独立卡片「AI 巧妙视角 / 二级结论速解」
 */
import { h } from '../../core/dom.js';
import { renderRichText } from '../../core/tex.js';
import { inferSubject } from '../../core/schema.js';
import { settings } from '../../core/settings.js';
import { icon } from '../../components/icons.js';
import { renderVisual } from '../../visual/visual-router.js';
import { renderEquation } from './equation.js';
import { createNoteRefPills } from '../shared/note-refs.js';

export function createDerivationSection(problemData, { progress, onZoomChange, onAskStep, cleanups = [] }) {
  const derivData = problemData.calculation?.derivation || { steps: [] };
  const steps = derivData.steps || [];

  let zoom = progress.zoomLevel || 2; // 默认展示「关键转化」档，既清晰又能直接看到方程头标与逐项批注、临界卡
  let showAnnotations = settings.get().showAnnotations !== false;

  const stepEls = [];

  // 三档变焦控件
  const zoomLabels = [
    { lv: 1, text: '骨架' },
    { lv: 2, text: '关键转化' },
    { lv: 3, text: '全部推演' },
  ];

  const zoomBtns = zoomLabels.map((item) =>
    h(
      'button',
      {
        type: 'button',
        'aria-pressed': String(zoom === item.lv),
        onClick: () => setZoom(item.lv),
      },
      item.text
    )
  );

  // 独立公式批注开关
  const annotInput = h('input', {
    type: 'checkbox',
    checked: showAnnotations,
    onChange: () => {
      showAnnotations = annotInput.checked;
      rootDeriv.classList.toggle('annot-off', !showAnnotations);
      settings.update({ showAnnotations });
    },
  });

  const annotSwitch = h(
    'label',
    { className: 'switch', title: '仅控制公式下方的中文批注显隐，方程头标条保持常驻' },
    annotInput,
    h('span', { className: 'switch-track', 'aria-hidden': 'true' }),
    h('span', null, '公式批注')
  );

  const bar = h(
    'div',
    { className: 'deriv-bar' },
    h('div', { className: 'seg', role: 'group', 'aria-label': '推演三档变焦' }, ...zoomBtns),
    annotSwitch
  );

  const stepsWrap = h('div');

  steps.forEach((st, idx) => {
    const moreBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-ghost btn-sm d-more',
        onClick: () => {
          const cur = Number(stepCard.dataset.level || zoom);
          const next = Math.min(3, cur + 1);
          stepCard.dataset.level = String(next);
          if (next === 3) stepCard.dataset.local = '1';
          moreBtn.textContent = next === 2 ? '继续展开全部代数求解 ↓' : '已展开本步';
        },
      },
      '展开本步方程与临界检验 ↓'
    );

    const askBtn = h(
      'button',
      {
        type: 'button',
        className: 'link-btn',
        onClick: () => onAskStep?.(`解题推演 · 第 ${idx + 1} 步「${st.title}」`),
      },
      h('span', { html: icon('chat'), style: { display: 'inline-flex' } }),
      h('span', null, '追问这一步')
    );

    const detailWrap = h('div', { className: 'd-detail', dataset: { min: '2' } });

    // 方程列表
    for (const eq of st.equations || []) {
      detailWrap.appendChild(renderEquation(eq));
    }

    // 淡琥珀左边框「临界检验卡」
    // 键名以 Prompt 契约为准（item / derivation / conclusion），
    // 同时兼容历史产物的 condition / judgement（避免老题两栏空白）
    for (const cc of st.criticalChecks || []) {
      const ccItem = cc.item ?? cc.condition ?? cc.criticalCondition ?? '';
      const ccDeriv = cc.derivation ?? cc.judgement ?? cc.reason ?? '';
      const ccConc = cc.conclusion ?? cc.result ?? '';
      detailWrap.appendChild(
        h(
          'div',
          { className: 'crit', dataset: { min: '2' } },
          h('div', { className: 'crit-title' }, h('span', { html: icon('alert'), style: { display: 'inline-flex' } }), '临界检验卡'),
          h(
            'dl',
            { className: 'crit-flow' },
            h('dt', null, '检验项'),
            h('dd', { html: renderRichText(ccItem) }),
            h('dt', null, '判据推导'),
            h('dd', { html: renderRichText(ccDeriv) }),
            h('dt', null, '结论'),
            h('dd', { className: 'concl', html: renderRichText(ccConc) })
          )
        )
      );
    }

    // 可折叠「思维追问」（q = 问题，a = 答案；兼容历史的 question / answer）
    for (const pr of st.probes || []) {
      const prQ = pr.q ?? pr.question ?? pr.prompt ?? '';
      const prA = pr.a ?? pr.answer ?? pr.response ?? '';
      detailWrap.appendChild(
        h(
          'details',
          { className: 'fold probe', dataset: { min: '2' } },
          h('summary', null, h('span', { html: renderRichText(`思维追问：${prQ}`) })),
          h('div', { className: 'fold-body', html: renderRichText(prA) })
        )
      );
    }

    const resultEl = st.result
      ? h(
          'div',
          { className: 'd-result', dataset: { min: '3' } },
          h('b', null, '本问结论'),
          h('span', { html: renderRichText(st.result) })
        )
      : null;

    const stepCard = h(
      'article',
      { className: 'd-step', dataset: { level: String(zoom) } },
      h(
        'div',
        { className: 'd-step-head' },
        h(
          'h3',
          { className: 'd-step-title' },
          h('span', { className: 'no' }, String(idx + 1)),
          h('span', { html: renderRichText(st.title) })
        ),
        h('div', { className: 'd-step-tools' }, askBtn)
      ),
      h('div', { className: 'd-skeleton', html: renderRichText(st.skeleton) }),
      createNoteRefPills(st.noteRefs),
      moreBtn,
      detailWrap,
      resultEl
    );

    stepEls.push({ card: stepCard, moreBtn });
    stepsWrap.appendChild(stepCard);
  });

  // 末尾独立卡片「AI 巧妙视角 / 二级结论速解」
  let aiEl = null;
  if (derivData.aiPerspective && (derivData.aiPerspective.points || []).length > 0) {
    const ai = derivData.aiPerspective;
    const aiVis = ai.visual
      ? renderVisual(ai.visual, {
          domain: problemData.meta.domain,
          problemTitle: problemData.meta.title,
          contextLabel: 'AI 巧妙视角配图',
          cleanups,
        })
      : null;

    aiEl = h(
      'div',
      { className: 'ai-card' },
      h(
        'div',
        { className: 'ai-title' },
        h('span', { html: icon('spark'), style: { display: 'inline-flex' } }),
        ai.title || 'AI 巧妙视角 / 二级结论速解'
      ),
      h(
        'ol',
        { className: 'ai-points' },
        ...ai.points.map((pt) => h('li', { html: renderRichText(pt) }))
      ),
      aiVis
    );
  }

  function setZoom(lv) {
    zoom = lv;
    zoomBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(zoomLabels[i].lv === lv)));
    stepEls.forEach(({ card, moreBtn }) => {
      card.dataset.level = String(lv);
      delete card.dataset.local;
      moreBtn.textContent = lv === 1 ? '展开本步方程与临界检验 ↓' : '继续展开全部代数求解 ↓';
    });
    onZoomChange?.(lv);
  }

  // 物理专属：工具选择决策树（按设问倒推 + 一段一定律校验）
  const isPhysics = inferSubject(problemData) === 'physics';
  const toolTreeEl = isPhysics
    ? h(
        'details',
        { className: 'phys-tool-tree', open: true, 'data-testid': 'phys-tool-tree' },
        h('summary', null, '物理工具选择决策树（按设问倒推 · 一段一定律）'),
        h(
          'div',
          { className: 'phys-tt-body' },
          h('div', { className: 'phys-tt-pre' }, '前置判断：磁通量在变吗？在变就先走「电磁感应三板斧」算出安培力，再进下方分支 →'),
          h(
            'div',
            { className: 'phys-tt-grid' },
            h('span', { className: 'phys-tt-item' }, h('b', null, '瞬间力 / 加速度'), ' → 牛顿第二定律'),
            h('span', { className: 'phys-tt-item' }, h('b', null, '速度与位移（不问时间）'), ' → 动能定理'),
            h('span', { className: 'phys-tt-item' }, h('b', null, '仅重力 / 弹力做功'), ' → 机械能守恒'),
            h('span', { className: 'phys-tt-item' }, h('b', null, '时间 / 冲量 / 多体共速'), ' → 动量定理 / 守恒'),
            h('span', { className: 'phys-tt-item' }, h('b', null, '热量 / 损失 / 相对位移'), ' → 能量守恒')
          ),
          h('div', { className: 'phys-tt-check' }, '一段一定律校验：若某一段需要两个定律或守恒条件不统一，说明漏切了一个事件点，请回「审题训练」补切！')
        )
      )
    : null;

  const rootDeriv = h('div', { className: `deriv${showAnnotations ? '' : ' annot-off'}` }, bar, toolTreeEl, stepsWrap, aiEl);

  const section = h(
    'section',
    { className: 'card block-card' },
    h(
      'div',
      { className: 'block-head' },
      h('h2', { className: 'block-title' }, h('span', { className: 'block-no' }, '二'), '解题推演'),
      h('span', { className: 'card-sub' }, '切换三档变焦，按需展开推导细节')
    ),
    h('div', { className: 'block-body' }, rootDeriv)
  );

  return section;
}
