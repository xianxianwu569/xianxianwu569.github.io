/**
 * 「审题训练」五步一体化引擎（对齐参考图：画简图 | 查物体 | 标几何 | 看接触 | 分模型）
 * - 顶部 5 步选项卡随 meta.domain 自动切换，第 5 步直接承载「分模型」子过程建模
 * - 前 4 步逐问推进（带 1/N 进度、浅松绿左边框原文引用框、病理级错因纠偏、折叠提示），
 *   题目正下方常驻动态生长的「我的简图」画布（答对一问实时画出一层结构或物理标注！）
 * - 底部提供「从头审题」「上一问」「下一问 →」连贯导航栏
 */
import { h, clear } from '../../core/dom.js';
import { getDomainConfig, normalizeErrorType } from '../../core/schema.js';
import { renderRichText } from '../../core/tex.js';
import { icon } from '../../components/icons.js';
import { createSketchBoard } from './sketch.js?v=3';
import { createModelingPanel } from './modeling.js?v=4';
import { jumpToBlock } from '../shared/scroll-to-block.js';

const ERR_TYPE_CLS = {
  '检索失败': 't-know',
  '审题失误': 't-read',
  '执行崩溃': 't-model',
};

export function createAuditSection(
  problemData,
  { progress, onSolved, onMistake, onModuleSolved, onResetAll, onRequestReset = null, onJumpToDerivation = null, onPersist, problemCard, cleanups = [] }
) {
  const domainCfg = getDomainConfig(problemData.meta.domain);
  // 审题训练步骤数据源：calculation.audit 为主，兼容 readingTraining / audit 别名
  const stepsData =
    (Array.isArray(problemData.calculation?.audit) && problemData.calculation.audit.length
      ? problemData.calculation.audit
      : Array.isArray(problemData.problem?.readingTraining) && problemData.problem.readingTraining.length
        ? problemData.problem.readingTraining
        : Array.isArray(problemData.readingTraining) && problemData.readingTraining.length
          ? problemData.readingTraining
          : Array.isArray(problemData.problem?.audit) && problemData.problem.audit.length
            ? problemData.problem.audit
            : []);
  const sentences = problemData.problem?.sentences || [];
  const pitfallList = problemData.calculation?.pitfallSummary || [];

  const solvedSet = new Set(progress.solvedAudit || []);
  const mistakeList = Array.isArray(progress.mistakes) ? [...progress.mistakes] : [];

  // 恢复之前已解锁的简图图层
  const initialLayers = [];
  for (const st of stepsData) {
    for (const q of st.questions || []) {
      if (solvedSet.has(q.id) && Array.isArray(q.unlockLayers)) {
        initialLayers.push(...q.unlockLayers);
      }
    }
  }
  const sketchBoard = createSketchBoard(problemData, { initialUnlocked: initialLayers });

  // 第 5 步内嵌「分模型」面板
  const modelingPanel = createModelingPanel(problemData, {
    progress,
    cleanups,
    onPersist,
    onModuleSolved: (mid) => {
      onModuleSolved?.(mid);
      renderTabs();
      renderNav();
    },
    // 子模型切换 / 结论展开会改变「下一个子模型 →」的语义，需即时刷新导航按钮
    onSubStateChange: () => {
      renderTabs();
      renderNav();
    },
  });

  // 每个前 4 步单独记住当前看到第几问（实现 1/2, 2/2 逐问聚焦体验）
  let activeTabIdx = 0; // 0..4 (4 = model)
  const qCursorByStep = new Map();

  const tabsWrap = h('div', { className: 'audit-5tabs', role: 'tablist', 'data-testid': 'audit-5tabs' });
  const stageWrap = h('div', { className: 'audit-stage' });
  const navWrap = h('div', { className: 'audit-nav', 'data-testid': 'audit-nav' });
  const pitfallWrap = h('div', { className: 'pitfall' });

  function getStepByKey(key, fallbackIdx) {
    // 兼容旧数据里第 1 步叫 locate 的情况
    if (key === 'sketch') {
      return stepsData.find((s) => s.step === 'sketch' || s.step === 'locate') || stepsData[0] || { step: 'sketch', questions: [] };
    }
    return stepsData.find((s) => s.step === key) || stepsData[fallbackIdx] || { step: key, questions: [] };
  }

  function isTabDone(tab, idx) {
    if (tab.key === 'model') return modelingPanel.isDone();
    const qs = getStepByKey(tab.key, idx).questions || [];
    return qs.length > 0 && qs.every((q) => solvedSet.has(q.id));
  }

  function renderTabs() {
    clear(tabsWrap);
    domainCfg.auditTabs.forEach((tab, idx) => {
      const done = isTabDone(tab, idx);
      const btn = h(
        'button',
        {
          type: 'button',
          role: 'tab',
          className: `audit-5tab${done ? ' is-done' : ''}`,
          'aria-selected': String(idx === activeTabIdx),
          'data-audit-tab': tab.key,
          onClick: () => {
            activeTabIdx = idx;
            renderTabs();
            renderStage();
          },
        },
        h('span', null, tab.label),
        done ? h('i', { className: 'audit-5dot', 'aria-hidden': 'true' }, '✓') : null
      );
      tabsWrap.appendChild(btn);
    });
  }

  function renderCorrectionBox(errType, correction) {
    const label = normalizeErrorType(errType);
    const cls = ERR_TYPE_CLS[label] || 't-read';
    const c = correction || {};
    return h(
      'div',
      { className: 'correction' },
      h(
        'div',
        { className: 'correction-head' },
        h('span', { className: `err-type ${cls}` }, label),
        h('span', { className: 'muted', style: { fontSize: '12.5px' } }, '病理级纠偏')
      ),
      h(
        'ol',
        null,
        c.diagnosis ? h('li', null, h('b', null, '错因'), h('span', { html: renderRichText(c.diagnosis) })) : null,
        c.principle ? h('li', null, h('b', null, '依据'), h('span', { html: renderRichText(c.principle) })) : null,
        c.action ? h('li', null, h('b', null, '切入'), h('span', { html: renderRichText(c.action) })) : null
      )
    );
  }

  function renderStage() {
    clear(stageWrap);
    const tab = domainCfg.auditTabs[activeTabIdx];

    // 第 5 个选项卡：直接展示「分模型」（分模块建模）
    if (tab.key === 'model') {
      stageWrap.appendChild(modelingPanel.el);
      renderNav();
      return;
    }

    const stepObj = getStepByKey(tab.key, activeTabIdx);
    const qs = stepObj.questions || [];
    if (qs.length === 0) {
      stageWrap.appendChild(h('p', { className: 'muted', style: { fontSize: '14px', padding: '10px 0' } }, '本步骤暂无额外问答，可直接进入下一步。'));
      stageWrap.appendChild(sketchBoard.el);
      renderNav();
      return;
    }

    const curIdx = Math.max(0, Math.min(qs.length - 1, qCursorByStep.get(tab.key) ?? 0));
    const q = qs[curIdx];
    const solved = solvedSet.has(q.id);
    const feedbackSlot = h('div');

    // 1. 进度行 + 大标题提问（参考图：1/2 画简图）
    stageWrap.appendChild(
      h(
        'div',
        { className: 'audit-progress-line' },
        h('span', { className: 'audit-step-counter' }, `${curIdx + 1} / ${qs.length}`),
        h('span', { className: 'muted' }, tab.label),
        qs.length > 1
          ? h(
              'div',
              { className: 'audit-mini-dots' },
              ...qs.map((item, i) =>
                h('button', {
                  type: 'button',
                  className: `audit-mini-dot${i === curIdx ? ' is-cur' : ''}${solvedSet.has(item.id) ? ' is-ok' : ''}`,
                  'aria-label': `切换到第 ${i + 1} 问`,
                  onClick: () => {
                    qCursorByStep.set(tab.key, i);
                    renderStage();
                  },
                }, String(i + 1))
              )
            )
          : null
      )
    );

    stageWrap.appendChild(h('h3', { className: 'audit-big-stem', html: renderRichText(q.stem) }));

    // 2. 原文引用高亮条（浅松绿底 + 左侧深松绿竖线，对齐参考图）
    const quoteText =
      q.quote ||
      (q.kind !== 'sentence_pick' && Array.isArray(q.answerSentenceIds) && q.answerSentenceIds.length
        ? q.answerSentenceIds
            .map((sid) => sentences.find((s) => s.id === sid)?.text || '')
            .filter(Boolean)
            .join(' ')
        : '');
    if (quoteText) {
      stageWrap.appendChild(h('div', { className: 'audit-quote-box', html: renderRichText(quoteText) }));
    }

    // 3. 选项区
    const optsWrap = h('div', { className: 'q-opts' });

    const showSolvedNote = () => {
      clear(feedbackSlot);
      const implicit = q.implicit;
      const layerMsg = Array.isArray(q.unlockLayers) && q.unlockLayers.length ? '（已在下方「我的简图」中绘出！）' : '';
      feedbackSlot.appendChild(
        h(
          'div',
          { className: 'solved-note' },
          h('span', { className: 'tag-word' }, '✓ 答对了'),
          implicit
            ? h('span', { html: renderRichText(`隐含转译：「${implicit.word}」 → ${implicit.physics} ${layerMsg}`) })
            : h('span', { html: renderRichText(`${q.whiteboardTag?.label || '判断准确'} ${layerMsg}`) })
        )
      );
    };

    const handleWrong = (btn, errType, correction, wrongLabel) => {
      btn.classList.add('is-wrong', 'shake');
      setTimeout(() => btn.classList.remove('shake'), 460);
      clear(feedbackSlot);
      feedbackSlot.appendChild(renderCorrectionBox(errType, correction));

      const exists = mistakeList.some((m) => m.qid === q.id && m.label === wrongLabel);
      if (!exists) {
        mistakeList.push({ qid: q.id, errorType: normalizeErrorType(errType), label: wrongLabel });
        onMistake?.(mistakeList);
        renderPitfall();
      }
    };

    const handleRight = (btn, hitSentenceIds = []) => {
      btn.classList.add('is-right');
      solvedSet.add(q.id);
      optsWrap.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      showSolvedNote();
      if (hitSentenceIds.length) {
        problemCard?.highlightSentences(hitSentenceIds, { flash: true });
      }
      // 实时在下方「我的简图」中动态绘出对应图层！
      const unlockIds = Array.isArray(q.unlockLayers) && q.unlockLayers.length ? q.unlockLayers : [q.id];
      sketchBoard.unlock(unlockIds, q.whiteboardTag?.label || '');
      onSolved?.(q.id, btn);
      renderTabs();
      renderPitfall();
      renderNav();
    };

    if (q.kind === 'sentence_pick') {
      const answerIds = q.answerSentenceIds || [];
      const optByKey = new Map((q.options || []).map((o) => [o.key, o]));
      sentences.forEach((s) => {
        const isAns = answerIds.includes(s.id);
        const btn = h(
          'button',
          {
            type: 'button',
            className: `q-opt is-sentence${solved && isAns ? ' is-right' : ''}`,
            disabled: solved,
            onClick: () => {
              if (isAns) {
                handleRight(btn, answerIds);
              } else {
                const cfg = optByKey.get(s.id) || {};
                handleWrong(
                  btn,
                  normalizeErrorType(cfg.errorType),
                  cfg.correction || {
                    diagnosis: `句子 ${s.id} 描述的是其他已知量，并未直接给出本题所问的约束条件。`,
                    principle: '审题时需逐句对应“表面性质 / 初始状态 / 临界字眼”到物理方程。',
                    action: '再扫读题干中含限定词的短句，找能直接决定规律是否适用的句子。',
                  },
                  `误选 ${s.id}`
                );
              }
            },
          },
          h('span', { className: 'k' }, s.id),
          h('span', { className: 't', html: renderRichText(s.text) })
        );
        optsWrap.appendChild(btn);
      });
    } else {
      (q.options || []).forEach((opt) => {
        const btn = h(
          'button',
          {
            type: 'button',
            className: `q-opt${solved && opt.correct ? ' is-right' : ''}`,
            disabled: solved,
            onClick: () => {
              if (opt.correct) {
                handleRight(btn, q.answerSentenceIds || []);
              } else {
                handleWrong(btn, opt.errorType, opt.correction, `${q.id} 误选 ${opt.key}`);
              }
            },
          },
          h('span', { className: 'k' }, opt.key),
          h('span', { className: 't', html: renderRichText(opt.text) })
        );
        optsWrap.appendChild(btn);
      });
    }

    if (solved) showSolvedNote();

    stageWrap.appendChild(optsWrap);
    stageWrap.appendChild(feedbackSlot);

    if (q.hint) {
      stageWrap.appendChild(
        h(
          'div',
          { className: 'q-foot' },
          h(
            'details',
            { className: 'fold' },
            h('summary', { className: 'audit-hint-link' }, q.hintLabel || '给我一个提示'),
            h('div', { className: 'fold-body muted', style: { fontSize: '13.5px' }, html: renderRichText(q.hint) })
          )
        )
      );
    }

    // 4. 问答正下方常驻动态生长的「我的简图」！
    stageWrap.appendChild(sketchBoard.el);
    renderNav();
  }

  function stepPrev() {
    const tab = domainCfg.auditTabs[activeTabIdx];
    if (tab.key === 'model') {
      if (modelingPanel.prevSub()) return;
      activeTabIdx = domainCfg.auditTabs.length - 2;
      const prevTab = domainCfg.auditTabs[activeTabIdx];
      const prevQs = getStepByKey(prevTab.key, activeTabIdx).questions || [];
      qCursorByStep.set(prevTab.key, Math.max(0, prevQs.length - 1));
      renderTabs();
      renderStage();
      return;
    }
    const cur = qCursorByStep.get(tab.key) ?? 0;
    if (cur > 0) {
      qCursorByStep.set(tab.key, cur - 1);
      renderStage();
    } else if (activeTabIdx > 0) {
      activeTabIdx -= 1;
      const prevTab = domainCfg.auditTabs[activeTabIdx];
      const prevQs = getStepByKey(prevTab.key, activeTabIdx).questions || [];
      qCursorByStep.set(prevTab.key, Math.max(0, prevQs.length - 1));
      renderTabs();
      renderStage();
    }
  }

  function stepNext() {
    const tab = domainCfg.auditTabs[activeTabIdx];
    if (tab.key === 'model') {
      modelingPanel.nextSub();
      return;
    }
    const qs = getStepByKey(tab.key, activeTabIdx).questions || [];
    const cur = qCursorByStep.get(tab.key) ?? 0;
    if (cur < qs.length - 1) {
      qCursorByStep.set(tab.key, cur + 1);
      renderStage();
    } else if (activeTabIdx < domainCfg.auditTabs.length - 1) {
      activeTabIdx += 1;
      const nextTab = domainCfg.auditTabs[activeTabIdx];
      qCursorByStep.set(nextTab.key, 0);
      renderTabs();
      renderStage();
    }
  }

  /** 原地清空全部引导内存态：完成标记 / 反馈 / 逐问游标 / 简图进度 / 分模型进度 */
  function resetAllLocal() {
    solvedSet.clear();
    mistakeList.length = 0;
    qCursorByStep.clear();
    activeTabIdx = 0;
    sketchBoard.reset();
    modelingPanel.reset();
    onResetAll?.();
    renderTabs();
    renderStage();
    renderPitfall();
  }

  /** 「重做训练」：优先走精析页的统一二次确认重置；无外部入口时退回原地清空 */
  function requestRedo() {
    if (typeof onRequestReset === 'function') onRequestReset();
    else resetAllLocal();
  }

  /**
   * 末尾「进入解题演推 →」：把视线直接送到下方解题区块。
   * 引擎可注入回调精确跳转；无回调时按 DOM 结构查找，兼容无该标题的题型兜底。
   */
  function jumpToDerivation() {
    // 顺手收起已完成的审题训练面板，让视线直接落到解题演推（回调 / 兜底两条路径一致）
    if (!collapsed) {
      collapsed = true;
      section.classList.add('is-collapsed');
      const ownToggle = collapseBtn.querySelector('span');
      if (ownToggle) ownToggle.textContent = '展开训练';
    }
    if (typeof onJumpToDerivation === 'function') {
      onJumpToDerivation();
      return;
    }
    const parent = section.parentElement;
    if (!parent || typeof parent.querySelectorAll !== 'function') return;
    const blocks = Array.from(parent.querySelectorAll('section.block-card'));
    const selfIdx = blocks.indexOf(section);
    if (selfIdx < 0) return;
    const titled = blocks.find((el, i) => {
      if (i <= selfIdx) return false;
      const title = el.querySelector('.block-title')?.textContent || '';
      return /解题\s*(演推|推演)|推导/.test(title);
    });
    const target = titled || blocks[selfIdx + 1];
    if (!target) return;

    // 折叠态自动展开；若目标区块带折叠按钮，同步按钮文案
    if (target.classList.contains('is-collapsed')) {
      target.classList.remove('is-collapsed');
      const toggle = target.querySelector('.collapse-btn span');
      if (toggle) toggle.textContent = String(toggle.textContent).replace('展开', '收起');
    }
    // 真实布局：右栏随文档滚动、桌面左栏才是独立滚动容器。
    // 由助手按目标相对位置精确滚动，并完成折叠展开与落点高亮。
    jumpToBlock(target);
  }

  function renderNav() {
    clear(navWrap);
    const tab = domainCfg.auditTabs[activeTabIdx];
    const isFirst = activeTabIdx === 0 && (qCursorByStep.get(tab.key) ?? 0) === 0;
    const isModel = tab.key === 'model';

    const resetBtn = h(
      'button',
      {
        type: 'button',
        className: 'link-btn',
        'data-testid': 'audit-reset',
        onClick: resetAllLocal,
      },
      '从头审题'
    );

    const prevBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        disabled: isFirst,
        onClick: stepPrev,
      },
      '上一问'
    );

    // 最后一个子模型答完 / 展示完结论后，按钮从「下一个子模型 →」切换为直达解题演推
    const atModelEnd = isModel && modelingPanel.isLastSub() && modelingPanel.isCurrentSubDone();
    const atQuestionEnd =
      activeTabIdx === domainCfg.auditTabs.length - 2 &&
      (qCursorByStep.get(tab.key) ?? 0) >= Math.max(0, (getStepByKey(tab.key, activeTabIdx).questions || []).length - 1);
    const nextLabel = atModelEnd
      ? '进入解题演推 →'
      : isModel
        ? '下一个子模型 →'
        : atQuestionEnd
          ? '进入分模型 →'
          : '下一问 →';

    const nextBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary btn-sm audit-next-btn',
        'data-testid': 'audit-next',
        'data-next-action': atModelEnd ? 'jump-derivation' : isModel ? 'next-sub' : atQuestionEnd ? 'enter-model' : 'next-question',
        onClick: () => {
          if (atModelEnd) jumpToDerivation();
          else stepNext();
        },
      },
      nextLabel
    );

    navWrap.appendChild(resetBtn);
    navWrap.appendChild(h('div', { className: 'row', style: { gap: '8px' } }, prevBtn, nextBtn));
  }

  function renderPitfall() {
    clear(pitfallWrap);
    const totalQ = stepsData.reduce((acc, s) => acc + (s.questions?.length || 0), 0);
    const solvedAll = totalQ > 0 && solvedSet.size >= totalQ;

    pitfallWrap.appendChild(
      h(
        'div',
        { className: 'pitfall-title' },
        h('span', { html: icon('alert'), style: { display: 'inline-flex' } }),
        '本题排雷小结',
        h('span', { className: 'pill', style: { marginLeft: 'auto', fontSize: '11.5px', height: '22px' } }, solvedAll ? '已全部解锁' : `进度 ${solvedSet.size}/${totalQ}`)
      )
    );

    const ul = h('ul', null, ...pitfallList.map((txt) => h('li', { html: renderRichText(txt) })));
    const body = h('div', { className: 'pitfall-body' }, ul);

    if (mistakeList.length > 0) {
      const mine = h(
        'div',
        { className: 'mine' },
        h('strong', null, `本次审题踩坑记录（${mistakeList.length} 处）：`),
        ...mistakeList.map((m) =>
          h(
            'div',
            { className: 'mine-item' },
            h('span', { className: `err-type ${ERR_TYPE_CLS[m.errorType] || 't-read'}` }, m.errorType),
            h('span', { className: 'muted' }, m.label)
          )
        )
      );
      body.appendChild(mine);
    }

    pitfallWrap.appendChild(body);
  }

  let collapsed = false;
  const collapseBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm collapse-btn',
      onClick: () => {
        collapsed = !collapsed;
        section.classList.toggle('is-collapsed', collapsed);
        collapseBtn.querySelector('span').textContent = collapsed ? '展开训练' : '收起训练';
      },
    },
    h('span', null, '收起训练'),
    h('span', { html: icon('chevronDown'), style: { display: 'inline-flex' } })
  );

  const redoBtn = h(
    'button',
    {
      type: 'button',
      className: 'link-btn audit-redo-btn',
      'data-testid': 'audit-redo-training',
      title: '清空全部引导环节的作答、✓ 标记与简图进度，从头重做',
      onClick: requestRedo,
    },
    '重做训练'
  );

  const section = h(
    'section',
    { className: 'card block-card' },
    h(
      'div',
      { className: 'block-head' },
      h('h2', { className: 'block-title' }, h('span', { className: 'block-no' }, '一'), '审题训练'),
      h('div', { className: 'row', style: { gap: '6px' } }, redoBtn, collapseBtn)
    ),
    h('div', { className: 'block-body' }, tabsWrap, stageWrap, navWrap, pitfallWrap)
  );

  renderTabs();
  renderStage();
  renderPitfall();

  return section;
}
