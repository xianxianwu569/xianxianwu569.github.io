/**
 * 选择 / 填空小题五段式深度精讲引擎（APP_SPEC §6）
 * 顶部自测作答区（支持先作答再揭晓，也可一键直接看精讲）+ 五段式：
 * ① 情境解读 ② 审题指导 ③ 物理建模 ④ 逐选项求解（含按需可视化） ⑤ 方法提炼与 AI 视角 + 认知卡片
 */
import { h, clear } from '../../core/dom.js';
import { db } from '../../core/db.js';
import { withClearedFields } from '../../core/merge.js';
import { renderRichText } from '../../core/tex.js';
import { inferSubject, normalizeErrorType } from '../../core/schema.js';
import { inferPhysicsModelKey } from '../../core/past-papers.js';
import { icon } from '../../components/icons.js';
import { renderVisual } from '../../visual/visual-router.js';
import { createProblemCard } from '../shared/problem-card.js';
import { createSplitLayout } from '../shared/split-layout.js';
import { createReviewCardsSection } from '../shared/verify-sheet.js';
import { createMistakeRemedySection } from '../shared/mistake-remedy.js';
import { createOptionCard } from './option-card.js';

export async function renderChoiceEngine({
  problemData,
  originalImageUrl = null,
  onAskStep,
  cleanups = [],
  canUndo = false,
  onApplyProblem = null,
  onUndo = null,
  onPersist = null,
}) {
  const pid = problemData.meta.id;
  const ch = problemData.choice || {};
  const opts = problemData.problem?.options || [];
  const answerSet = new Set(ch.answer || []);
  const isMultiple = Boolean(ch.multiple || answerSet.size > 1);
  const isFill = problemData.meta.type === 'fill' || opts.length === 0;

  const saved = (await db.get('progress', pid)) || {
    problemId: pid,
    selected: [],
    revealed: false,
    mistakes: [],
  };
  if (!Array.isArray(saved.mistakes)) saved.mistakes = [];
  // 每次落盘都盖时间戳：progress 记录靠 updatedAt 判新旧，缺失会被合并引擎当成最旧记录
  const persist = () => {
    saved.updatedAt = Date.now();
    return db.put('progress', saved).catch(() => {});
  };

  const problemCard = createProblemCard(problemData, { originalImageUrl });

  // ----- 作答互动卡 -----
  const selected = new Set(saved.selected || []);
  let revealed = Boolean(saved.revealed);
  // 「重置作答与错因」之后必须解除五段式遮罩：否则错因处方区被 locked-mask 盖住，
  // 用户无法重新勾选错因（答案选项本身在 revealed=false 时已可重新点选）。
  const forceUnlock = Number.isFinite(saved.answerResetAt);

  const verdictSlot = h('div');
  const optBtns = [];

  const submitBtn = h('button', { type: 'button', className: 'btn btn-primary btn-sm' }, '提交核对答案');
  const skipBtn = h('button', { type: 'button', className: 'btn btn-ghost btn-sm' }, '直接展开五段式精讲');
  const resetBtn = h('button', { type: 'button', className: 'btn btn-outline btn-sm hidden' }, '重新自测');

  function updateAnswerUI() {
    clear(verdictSlot);
    optBtns.forEach(({ key, btn }) => {
      btn.classList.remove('is-right', 'is-wrong', 'is-miss');
      btn.disabled = revealed;
      btn.setAttribute('aria-pressed', String(!revealed && selected.has(key)));
      if (revealed) {
        const inAns = answerSet.has(key);
        const inSel = selected.has(key);
        if (inAns && inSel) btn.classList.add('is-right');
        else if (inAns && !inSel) btn.classList.add('is-miss');
        else if (!inAns && inSel) btn.classList.add('is-wrong');
      }
    });

    submitBtn.classList.toggle('hidden', revealed);
    skipBtn.classList.toggle('hidden', revealed);
    resetBtn.classList.toggle('hidden', !revealed);
    lockedWrap.classList.toggle('is-locked', !revealed && !forceUnlock);

    if (revealed) {
      const correct = selected.size === answerSet.size && [...answerSet].every((k) => selected.has(k));
      const ansText = [...answerSet].join('');
      const selText = selected.size ? [...selected].sort().join('') : '未作答';
      verdictSlot.appendChild(
        h(
          'div',
          { className: `ans-verdict ${correct ? 'ok' : 'bad'}` },
          h('strong', null, correct ? '✓ 完全正确！' : selected.size ? '还有偏差，顺着下面五段式逐项看透' : '已为你展开完整五段式精讲'),
          h('span', { className: 'pill pill-pine' }, `标准答案：${ansText || (ch.blanks || []).join('；')}`),
          selected.size ? h('span', { className: 'pill' }, `你的选择：${selText}`) : null
        )
      );
      // 高亮审题指导关联原句
      const hitIds = (ch.auditGuide || []).map((g) => g.sentenceId).filter(Boolean);
      if (hitIds.length) problemCard.highlightSentences(hitIds);
    }
  }

  let answerCard = null;
  if (!isFill) {
    const grid = h(
      'div',
      { className: 'opt-grid' },
      ...opts.map((opt) => {
        const btn = h(
          'button',
          {
            type: 'button',
            className: 'ans-opt',
            'aria-pressed': String(selected.has(opt.key)),
            onClick: () => {
              if (revealed) return;
              if (isMultiple) {
                if (selected.has(opt.key)) selected.delete(opt.key);
                else selected.add(opt.key);
              } else {
                selected.clear();
                selected.add(opt.key);
              }
              saved.selected = [...selected];
              persist();
              updateAnswerUI();
            },
          },
          opt.key
        );
        optBtns.push({ key: opt.key, btn });
        return btn;
      })
    );

    submitBtn.addEventListener('click', () => {
      if (selected.size === 0) {
        submitBtn.classList.add('shake');
        setTimeout(() => submitBtn.classList.remove('shake'), 440);
        return;
      }
      revealed = true;
      saved.revealed = true;
      // 选错时自动归类错因到 progress.mistakes
      for (const key of selected) {
        if (!answerSet.has(key)) {
          const ana = (ch.optionAnalyses || []).find((a) => a.key === key);
          const et = normalizeErrorType(ana?.errorType || '审题失误');
          const label = `误选 ${key}${ana?.title ? `（${ana.title}）` : ''}`;
          if (!saved.mistakes.some((m) => m.qid === `opt-${key}` && m.errorType === et)) {
            saved.mistakes.push({ qid: `opt-${key}`, errorType: et, label });
          }
        }
      }
      remedySection?.sync(saved.mistakes);
      persist();
      updateAnswerUI();
    });

    skipBtn.addEventListener('click', () => {
      revealed = true;
      saved.revealed = true;
      persist();
      updateAnswerUI();
    });

    resetBtn.addEventListener('click', () => {
      revealed = false;
      selected.clear();
      saved.selected = [];
      saved.revealed = false;
      // 显式清空必须打清空意图标记，否则云端旧值会在下次合并时补齐回来
      saved.clearedFields = withClearedFields(saved, ['selected', 'revealed']).clearedFields;
      persist();
      updateAnswerUI();
    });

    answerCard = h(
      'section',
      { className: 'card card-pad answer-card' },
      h(
        'div',
        { className: 'card-head' },
        h('h2', { className: 'card-title' }, isMultiple ? '先独立判断（多选题）' : '先独立判断（单选题）'),
        h('span', { className: 'card-sub' }, isMultiple ? '可选多个选项，提交后核对并解锁精讲' : '选定后提交核对')
      ),
      grid,
      h('div', { className: 'ans-actions' }, h('div', { className: 'row' }, submitBtn, resetBtn), skipBtn),
      verdictSlot
    );
  } else {
    revealed = true;
  }

  // ----- 五段式深度精讲 -----
  // 1. 情境解读
  const sec1 = h(
    'section',
    { className: 'card card-pad' },
    h('h2', { className: 'sec-title' }, h('span', { className: 'zh' }, '一'), '情境解读'),
    h('div', { className: 'sec-body scene-text', html: renderRichText(ch.scene || '') })
  );

  // 2. 审题指导
  const sec2 = h(
    'section',
    { className: 'card card-pad' },
    h('h2', { className: 'sec-title' }, h('span', { className: 'zh' }, '二'), '审题指导'),
    h(
      'div',
      { className: 'sec-body guide-list' },
      ...(ch.auditGuide || []).map((g) =>
        h(
          'div',
          {
            className: 'guide-item',
            style: { cursor: g.sentenceId ? 'pointer' : 'default' },
            onClick: () => {
              if (g.sentenceId) problemCard.highlightSentences([g.sentenceId], { flash: true });
            },
          },
          h(
            'div',
            { className: 'guide-quote' },
            g.sentenceId ? h('span', { className: 'pill', style: { height: '22px', fontSize: '11.5px' } }, g.sentenceId) : null,
            h('mark', { html: renderRichText(g.quote) }),
            h('span', { className: 'guide-arrow' }, '→ 隐含转译')
          ),
          h('div', { className: 'guide-meaning', html: renderRichText(g.meaning || g.translate || '') })
        )
      )
    )
  );

  // 3. 学科核心建模（支持内嵌交互动图如 3D 动态截面）
  const mdl = ch.modeling || {};
  const subj = inferSubject(problemData);
  const modelHeading = subj === 'math' ? '数学建模与动态图示' : subj === 'english' || subj === 'chinese' ? '语篇结构建模' : '物理建模';
  const modelVisEl = mdl.visual
    ? renderVisual(mdl.visual, {
        domain: problemData.meta.domain,
        problemTitle: problemData.meta.title,
        contextLabel: `${modelHeading}图示`,
        cleanups,
        onVisualChanged: (nextVis) => {
          mdl.visual = nextVis;
          onPersist?.();
        },
      })
    : null;
  const physChoiceHint =
    subj === 'physics'
      ? h(
          'div',
          { className: 'phys-choice-guide', 'data-testid': 'phys-choice-guide' },
          h(
            'div',
            { className: 'row', style: { flexWrap: 'wrap', gap: '6px', marginBottom: '6px' } },
            h('span', { className: 'pill pill-pine' }, `主角模型：${inferPhysicsModelKey({ data: problemData })}`),
            h('span', { className: 'pill' }, '三遍扫描：先认模型白赚条件 → 设问倒推工具 → 剥情境')
          ),
          h(
            'div',
            { className: 'muted', style: { fontSize: '12.5px', lineHeight: '1.6' } },
            '若含图像先做三动作：① 纵÷横=斜率（比值连原点 / 变化率看切线）；② 纵×横=面积（轴下记负）；③ 不过原点必查截距与折点。'
          )
        )
      : null;

  const sec3 = h(
    'section',
    { className: 'card card-pad' },
    h('h2', { className: 'sec-title' }, h('span', { className: 'zh' }, '三'), modelHeading),
    h(
      'div',
      { className: 'sec-body model-box' },
      mdl.motherModel ? h('div', { className: 'model-mother' }, `母题模型 · ${mdl.motherModel}`) : null,
      physChoiceHint,
      (mdl.features || []).length
        ? h('ul', { className: 'model-features' }, ...mdl.features.map((f) => h('li', { html: renderRichText(f) })))
        : null,
      (mdl.laws || []).length
        ? h('div', { className: 'model-laws' }, ...mdl.laws.map((l) => h('div', { className: 'law', html: renderRichText(l) })))
        : null,
      modelVisEl
    )
  );

  // 4. 逐选项求解（A/B/C/D 独立展开卡）
  const optCards = [];
  const analysisMap = new Map((ch.optionAnalyses || []).map((a) => [a.key, a]));
  const optionCardEls = opts.map((opt) => {
    const ana = analysisMap.get(opt.key) || { key: opt.key, verdict: answerSet.has(opt.key), derivation: [] };
    // 默认展开带交互动图的首个选项（A），让用户揭晓后一眼看见滑块动图
    const defaultOpen = Boolean(ana.visual && ana.visual.type === 'parametric' && opt.key === 'A');
    const oc = createOptionCard({
      opt,
      analysis: ana,
      problemData,
      defaultOpen,
      onAskStep,
      onPersist,
      cleanups,
    });
    optCards.push(oc);
    return oc.el;
  });

  let allOptOpen = false;
  const expandAllOptsBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      onClick: () => {
        allOptOpen = !allOptOpen;
        expandAllOptsBtn.textContent = allOptOpen ? '收起全部选项' : '展开全部选项';
        optCards.forEach((c) => c.setOpen(allOptOpen));
      },
    },
    '展开全部选项'
  );

  const sec4 = h(
    'section',
    { className: 'card card-pad' },
    h(
      'div',
      { className: 'row-between' },
      h('h2', { className: 'sec-title' }, h('span', { className: 'zh' }, '四'), '逐选项求解'),
      opts.length ? expandAllOptsBtn : null
    ),
    h('div', { className: 'sec-body opt-cards' }, ...optionCardEls)
  );

  // 5. 方法提炼与 AI 视角
  const ms = ch.methodSummary || {};
  const sec5 = h(
    'section',
    { className: 'card card-pad' },
    h('h2', { className: 'sec-title' }, h('span', { className: 'zh' }, '五'), '方法提炼与 AI 视角'),
    h(
      'div',
      { className: 'sec-body stack' },
      h(
        'div',
        { className: 'summary-cols' },
        h(
          'div',
          { className: 'summary-col' },
          h('h4', null, '核心知识点'),
          h('ul', null, ...(ms.knowledge || []).map((k) => h('li', { html: renderRichText(k) })))
        ),
        h(
          'div',
          { className: 'summary-col' },
          h('h4', null, '通用方法策略'),
          h('ul', null, ...(ms.strategy || []).map((s) => h('li', { html: renderRichText(s) })))
        )
      ),
      (ms.aiPerspective || []).length
        ? h(
            'div',
            { className: 'ai-card', style: { marginTop: '4px' } },
            h('div', { className: 'ai-title' }, h('span', { html: icon('spark'), style: { display: 'inline-flex' } }), 'AI 巧妙视角 / 二级结论速解'),
            h('ol', { className: 'ai-points' }, ...ms.aiPerspective.map((p) => h('li', { html: renderRichText(p) })))
          )
        : null
    )
  );

  const remedySection = createMistakeRemedySection(problemData, {
    initialMistakes: saved.mistakes,
    initialDecision: saved.decision || null,
    enableDecisionLog: true,
    onAddMistake: (entry) => {
      saved.mistakes = Array.isArray(saved.mistakes) ? [...saved.mistakes, entry] : [entry];
      persist();
    },
    onRemoveMistake: (_removed, idx) => {
      if (Array.isArray(saved.mistakes)) {
        saved.mistakes.splice(idx, 1);
        persist();
      }
    },
    onDecisionChange: (decision) => {
      saved.decision = decision;
      persist();
    },
  });

  const reviewSection = createReviewCardsSection(problemData.reviewCards, { problemId: pid });

  const fiveWrap = h('div', { className: 'five' }, sec1, sec2, sec3, sec4, sec5, remedySection.el, reviewSection);

  const lockedWrap = h(
    'div',
    { className: `locked-wrap${revealed || forceUnlock ? '' : ' is-locked'}` },
    h('div', { className: 'locked-inner' }, fiveWrap),
    h(
      'div',
      { className: 'locked-mask' },
      h(
        'div',
        { className: 'locked-mask-card' },
        h('p', null, '先试着在上方选出你的答案，或者直接解锁五段式深度精讲与互动动图。'),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            onClick: () => {
              revealed = true;
              saved.revealed = true;
              persist();
              updateAnswerUI();
            },
          },
          '立即展开五段式精讲'
        )
      )
    )
  );

  if (!isFill) updateAnswerUI();

  const rightBlocks = answerCard ? [answerCard, lockedWrap] : [fiveWrap];

  return createSplitLayout({
    problemData,
    leftBlocks: [problemCard.el],
    rightBlocks,
    cleanups,
    canUndo,
    onApplyProblem,
    onUndo,
  });
}
