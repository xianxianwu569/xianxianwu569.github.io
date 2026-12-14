/**
 * 高中数学错题呈现引擎（基于《"注意到"，是中国数学教育最大的谎言》重构版）
 * 严格落实 5 大核心呈现单元：
 * 单元 1 · 读题翻译、扫锚点 & 动态图解（Step 0 + Step 1）
 * 单元 2 · 方法工具箱（触发信号 · 代价 · 失败止损红线）与坑点（Step 2）
 * 单元 3 · 解题步骤（支持「完整展开」与「遮答案接力」双模式）
 * 单元 4 · 决策链回写与病灶诊断（A / 审题 / B / C 细分 4 项计算故障 + 对症处方）
 * 单元 5 · 锚点复盘卡（裸信号→工具，当天回顾打卡）+ 默认折叠的「进阶：横向串联 & 变题思考」
 */
import { h, clear } from '../../core/dom.js';
import { db } from '../../core/db.js';
import { renderRichText } from '../../core/tex.js';
import { markTodayChecked } from '../../core/review.js';
import { snackbar } from '../../components/snackbar.js';
import { undoLastCheckin } from '../../core/review-undo.js';
import { icon } from '../../components/icons.js';
import { toast } from '../../components/toast.js';
import { renderVisual } from '../../visual/visual-router.js';
import { createProblemCard } from '../shared/problem-card.js';
import { createSplitLayout } from '../shared/split-layout.js';
import { createMistakeRemedySection } from '../shared/mistake-remedy.js';
import { renderEquation } from '../calc/equation.js';
import { createNoteRefPills } from '../shared/note-refs.js';

export function resolveMathBook(problemData) {
  const mb = problemData.mathBook || {};
  const ms = problemData.mathSummary || {};
  const isCalc = problemData.meta.type === 'calculation';
  const ch = problemData.choice || {};
  const calc = problemData.calculation || {};

  // 1. 涉及知识点
  const knowledgePoints = Array.isArray(mb.knowledgePoints) && mb.knowledgePoints.length
    ? mb.knowledgePoints
    : Array.isArray(ms.knowledgePoints) && ms.knowledgePoints.length
      ? ms.knowledgePoints
      : [...(problemData.meta?.modules || []), ...(ch.methodSummary?.knowledge || [])].filter(Boolean);

  // 2. 扫锚点列表（仅取真实数据，绝不注入模板套话 why）
  let anchors = Array.isArray(mb.anchors) && mb.anchors.length ? mb.anchors : [];
  if (!anchors.length && Array.isArray(ch.auditGuide) && ch.auditGuide.length) {
    anchors = ch.auditGuide.map((g) => ({
      cue: g.quote,
      translation: g.meaning || g.translate || '',
      why: g.why || '',
    }));
  }
  if (!anchors.length && Array.isArray(ms.triggerCues) && ms.triggerCues.length) {
    anchors = ms.triggerCues.map((c) => {
      const [l, r] = String(c).split('→');
      return { cue: (l || c).trim(), translation: (r || '').trim(), why: '' };
    });
  }

  // 3. 工具箱条目（触发信号 / 代价 / 失败止损）：宁缺毋滥，缺失时返回空数组，严禁伪造「代价：中 / 超过5行止损」
  const toolbox = Array.isArray(mb.toolbox) && mb.toolbox.length ? mb.toolbox : [];

  // 4. 坑点与二级结论边界
  const pitfalls = Array.isArray(mb.pitfalls) && mb.pitfalls.length
    ? mb.pitfalls
    : Array.isArray(ms.pitfalls) && ms.pitfalls.length
      ? ms.pitfalls
      : (isCalc ? (calc.pitfallSummary || []) : (ch.modeling?.features || []));

  // 5. 锚点复盘卡（正面裸信号 / 反面工具+止损）
  let anchorCards = Array.isArray(mb.anchorCards) && mb.anchorCards.length ? mb.anchorCards : [];
  if (!anchorCards.length) {
    anchorCards = (problemData.reviewCards || []).map((rc, i) => ({
      id: rc.id || `AC${i + 1}`,
      signal: rc.q,
      tool: rc.a,
      topic: rc.topic || problemData.meta?.modules?.[0] || '数学',
    }));
  }

  // 6. 动态图解
  const visuals = [];
  if (isCalc) {
    for (const m of calc.modules || []) {
      if (m.visual) visuals.push({ title: m.title || m.name || '动态图解', visual: m.visual, obj: m });
    }
  } else if (ch.modeling?.visual) {
    visuals.push({ title: ch.modeling.motherModel || '动态图解', visual: ch.modeling.visual, obj: ch.modeling });
  }

  // 7. 进阶（横向串联 & 变题思考）
  const advanced = mb.advanced || null;

  return { knowledgePoints, anchors, toolbox, pitfalls, anchorCards, visuals, advanced };
}

const ROLE_META = {
  primary: { label: '首选正路', cls: 'is-primary' },
  compare: { label: '对比路线', cls: 'is-compare' },
  trap: { label: '常见错路 / 高代价', cls: 'is-trap' },
};

const COST_CLS = {
  '极低': 'cost-low',
  '低': 'cost-low',
  '中': 'cost-mid',
  '高': 'cost-high',
};

export async function renderMathEngine({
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
  const isCalc = problemData.meta.type === 'calculation';
  const saved = (await db.get('progress', pid)) || {
    problemId: pid,
    mistakes: [],
    decisionLog: { mine: '', prescription: '' },
    zoomLevel: 3,
  };
  if (!Array.isArray(saved.mistakes)) saved.mistakes = [];
  if (!saved.decisionLog) saved.decisionLog = { mine: '', prescription: '' };
  // 每次落盘都盖时间戳：progress 记录靠 updatedAt 判新旧，缺失会被合并引擎当成最旧记录
  const persist = () => {
    saved.updatedAt = Date.now();
    return db.put('progress', saved).catch(() => {});
  };

  const problemCard = createProblemCard(problemData, { originalImageUrl });
  const info = resolveMathBook(problemData);
  const rightBlocks = [];

  // ==================== 单元 1 · 读题翻译、扫锚点 & 动态图解 ====================
  const visEls = info.visuals.map((v) => {
    const el = renderVisual(v.visual, {
      domain: problemData.meta.domain,
      problemTitle: problemData.meta.title,
      contextLabel: v.title,
      cleanups,
      onVisualChanged: (nextVis) => {
        v.obj.visual = nextVis;
        onPersist?.();
      },
    });
    return h(
      'div',
      { className: 'math-vis-item' },
      info.visuals.length > 1 ? h('div', { className: 'math-vis-sub' }, v.title) : null,
      el
    );
  });

  const unit1 = h(
    'section',
    { className: 'card block-card', 'data-testid': 'math-unit-1' },
    h(
      'div',
      { className: 'block-head' },
      h('h2', { className: 'block-title' }, h('span', { className: 'block-no' }, '一'), '读题翻译 · 扫锚点'),
      h('span', { className: 'card-sub' }, '出题人不做慈善，先看清信号再动笔')
    ),
    h(
      'div',
      { className: 'block-body stack' },
      h(
        'div',
        { className: 'math-kp-strip' },
        h('span', { className: 'math-strip-lbl' }, '涉及知识点'),
        h(
          'div',
          { className: 'math-c-pills' },
          ...(info.knowledgePoints.length
            ? info.knowledgePoints.map((kp) => h('span', { className: 'pill pill-pine', html: renderRichText(kp) }))
            : [h('span', { className: 'muted' }, '见下方解题步骤')])
        )
      ),
      info.anchors.length
        ? h(
            'div',
            { className: 'anchor-list', 'data-testid': 'anchor-radar' },
            ...info.anchors.map((a, idx) =>
              h(
                'div',
                { className: 'anchor-row' },
                h('span', { className: 'anchor-idx' }, `锚点 ${idx + 1}`),
                h(
                  'div',
                  { className: 'anchor-body' },
                  h(
                    'div',
                    { className: 'anchor-top' },
                    h('mark', { className: 'anchor-cue', html: renderRichText(a.cue) }),
                    a.translation ? h('span', { className: 'anchor-arrow' }, '→') : null,
                    a.translation ? h('span', { className: 'anchor-trans', html: renderRichText(a.translation) }) : null
                  ),
                  a.why ? h('div', { className: 'anchor-why', html: renderRichText(`出题人意图：${a.why}`) }) : null
                )
              )
            )
          )
        : null,
      visEls.length ? h('div', { className: 'stack', style: { marginTop: '4px' } }, ...visEls) : null
    )
  );
  rightBlocks.push(unit1);

  // ==================== 单元 2 · 方法工具箱（触发 / 代价 / 止损）与坑点 ====================
  const toolCards = info.toolbox.map((tb) => {
    const rm = ROLE_META[tb.role] || ROLE_META.primary;
    const costCls = COST_CLS[tb.cost] || 'cost-mid';
    return h(
      'article',
      { className: `tool-card ${rm.cls}` },
      h(
        'div',
        { className: 'tool-head' },
        h('span', { className: `tool-role ${rm.cls}` }, rm.label),
        h('strong', { className: 'tool-name', html: renderRichText(tb.name) }),
        tb.cost ? h('span', { className: `tool-cost ${costCls}` }, `代价：${tb.cost}`) : null
      ),
      h(
        'dl',
        { className: 'tool-fields' },
        h('dt', null, '① 触发信号'),
        h('dd', { html: renderRichText(tb.trigger || '—') }),
        h('dt', null, '② 计算代价'),
        h('dd', { html: renderRichText(tb.costNote || tb.cost || '—') }),
        h('dt', null, '③ 失败止损'),
        h('dd', { className: 'is-fail', html: renderRichText(tb.failSignal || '—') })
      )
    );
  });

  const unit2 = h(
    'section',
    { className: 'card block-card', 'data-testid': 'math-unit-2' },
    h(
      'div',
      { className: 'block-head' },
      h('h2', { className: 'block-title' }, h('span', { className: 'block-no' }, '二'), '方法工具箱 · 候选排序与止损'),
      h('span', { className: 'card-sub' }, '先派便宜的兵，见失败特征立刻撤退')
    ),
    h(
      'div',
      { className: 'block-body stack' },
      toolCards.length
        ? h('div', { className: 'tool-grid' }, ...toolCards)
        : h(
            'div',
            { className: 'muted', 'data-testid': 'math-toolbox-empty', style: { fontSize: '13px', padding: '10px 12px', background: 'var(--bg-subtle, #F5F2EB)', borderRadius: '8px' } },
            '本题暂未补全方法工具箱（触发信号 / 计算代价 / 失败止损特征），可通过 AI 精析或免 API 助手补充。'
          ),
      info.pitfalls.length
        ? h(
            'div',
            { className: 'math-c-block is-pit' },
            h('div', { className: 'math-c-label' }, '本题坑点与二级结论边界（选填秒杀 vs 大题须证）'),
            h('ul', { className: 'math-c-list' }, ...info.pitfalls.map((p) => h('li', { html: renderRichText(p) })))
          )
        : null
    )
  );
  rightBlocks.push(unit2);

  // ==================== 单元 3 · 解题步骤（完整展开 / 遮答案接力双模式） ====================
  let relayMode = false; // 默认完整展开，方便收集核对
  let revealedSteps = 1;

  // 构建步骤项列表（同时兼容解答大题 steps 与选择/填空小题）
  const stepItems = [];
  if (isCalc) {
    const steps = problemData.calculation?.derivation?.steps || [];
    steps.forEach((st, idx) => {
      const detail = h('div', { className: 'stack', style: { gap: '8px' } });
      if (st.skeleton) detail.appendChild(h('div', { className: 'd-skeleton', html: renderRichText(st.skeleton) }));
      const refEl = createNoteRefPills(st.noteRefs);
      if (refEl) detail.appendChild(refEl);
      for (const eq of st.equations || []) detail.appendChild(renderEquation(eq));
      for (const cc of st.criticalChecks || []) {
        detail.appendChild(
          h(
            'div',
            { className: 'crit' },
            h('div', { className: 'crit-title' }, h('span', { html: icon('alert'), style: { display: 'inline-flex' } }), '临界检验'),
            h(
              'dl',
              { className: 'crit-flow' },
              h('dt', null, '检验项'), h('dd', { html: renderRichText(cc.item) }),
              h('dt', null, '判据'), h('dd', { html: renderRichText(cc.derivation) }),
              h('dt', null, '结论'), h('dd', { className: 'concl', html: renderRichText(cc.conclusion) })
            )
          )
        );
      }
      if (st.result) {
        detail.appendChild(h('div', { className: 'd-result' }, h('b', null, '本问结论'), h('span', { html: renderRichText(st.result) })));
      }
      stepItems.push({
        title: st.title,
        askLabel: `解题步骤 · 第 ${idx + 1} 步「${st.title}」`,
        contentEl: detail,
      });
    });
  } else {
    const ch = problemData.choice || {};
    const optMap = new Map((problemData.problem?.options || []).map((o) => [o.key, o]));
    if (ch.scene) {
      stepItems.push({
        title: '核心破题思路',
        askLabel: '选择小题破题思路',
        contentEl: h('p', { style: { fontSize: '14px', lineHeight: 1.85, color: 'var(--ink-2)' }, html: renderRichText(ch.scene) }),
      });
    }
    for (const oa of ch.optionAnalyses || []) {
      const optText = optMap.get(oa.key)?.text || '';
      stepItems.push({
        title: `选项 ${oa.key} · ${oa.verdict ? '✓ 正确' : '✕ 排除'}`,
        askLabel: `选项 ${oa.key} 推导`,
        contentEl: h(
          'div',
          { className: `math-opt-row ${oa.verdict ? 'is-right' : 'is-wrong'}` },
          optText ? h('div', { style: { fontWeight: 700, marginBottom: '6px', fontSize: '14px' }, html: renderRichText(`${oa.key}. ${optText}`) }) : null,
          h('ul', { className: 'math-opt-lines' }, ...(oa.derivation || (oa.body ? [oa.body] : [])).map((ln) => h('li', { html: renderRichText(ln) })))
        ),
      });
    }
  }

  const stepsContainer = h('div', { className: 'stack' });
  const relayBar = h('div', { className: 'relay-bar' });

  const fullModeBtn = h('button', {
    type: 'button',
    'aria-pressed': 'true',
    'data-testid': 'mode-full-btn',
    onClick: () => { relayMode = false; renderSteps(); },
  }, '完整展开');
  const relayModeBtn = h('button', {
    type: 'button',
    'aria-pressed': 'false',
    'data-testid': 'mode-relay-btn',
    onClick: () => { relayMode = true; revealedSteps = 1; renderSteps(); },
  }, '遮答案接力');

  function renderSteps() {
    fullModeBtn.setAttribute('aria-pressed', String(!relayMode));
    relayModeBtn.setAttribute('aria-pressed', String(relayMode));
    clear(stepsContainer);
    clear(relayBar);

    stepItems.forEach((item, idx) => {
      const isHidden = relayMode && idx >= revealedSteps;
      const askBtn = h(
        'button',
        { type: 'button', className: 'link-btn', onClick: () => onAskStep?.(item.askLabel) },
        h('span', { html: icon('chat'), style: { display: 'inline-flex' } }),
        h('span', null, '追问这一步')
      );

      stepsContainer.appendChild(
        h(
          'article',
          { className: `d-step${isHidden ? ' is-relay-masked' : ''}`, 'data-step-idx': String(idx) },
          h(
            'div',
            { className: 'd-step-head' },
            h('h3', { className: 'd-step-title' }, h('span', { className: 'no' }, String(idx + 1)), h('span', { html: renderRichText(item.title) })),
            !isHidden ? h('div', { className: 'd-step-tools' }, askBtn) : h('span', { className: 'pill' }, '已遮挡 · 先自己往下推')
          ),
          isHidden
            ? h('div', { className: 'relay-blur-hint' }, '合上答案，自己在草稿纸上接着上一步往下推；推不动再点下方「放开下一步」。')
            : item.contentEl
        )
      );
    });

    if (relayMode) {
      const hasMore = revealedSteps < stepItems.length;
      relayBar.style.display = 'flex';
      relayBar.appendChild(
        h('span', { className: 'muted', style: { fontSize: '13px' } }, `接力进度：已放开 ${Math.min(revealedSteps, stepItems.length)} / ${stepItems.length} 步`)
      );
      relayBar.appendChild(
        h(
          'div',
          { className: 'row', style: { gap: '8px' } },
          hasMore
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-primary btn-sm',
                  'data-testid': 'relay-next-btn',
                  onClick: () => { revealedSteps++; renderSteps(); },
                },
                `推不动了 · 放开第 ${revealedSteps + 1} 步 →`
              )
            : h('span', { className: 'pill pill-pine' }, '✓ 全部步骤已放开'),
          revealedSteps > 1
            ? h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => { revealedSteps = 1; renderSteps(); } }, '重置回第 1 步')
            : null
        )
      );
    } else {
      relayBar.style.display = 'none';
    }
  }

  const ansBadge = !isCalc && (problemData.choice?.answer?.length || problemData.choice?.blanks?.length)
    ? h('span', { className: 'pill pill-pine' }, `答案：${(problemData.choice.answer || problemData.choice.blanks).join('、')}`)
    : null;

  const aiPersp = isCalc ? problemData.calculation?.derivation?.aiPerspective : null;
  const aiPerspEl = aiPersp && (aiPersp.points || []).length
    ? h(
        'div',
        { className: 'ai-card', style: { marginTop: '12px' } },
        h('div', { className: 'ai-title' }, h('span', { html: icon('spark'), style: { display: 'inline-flex' } }), aiPersp.title || '高阶数形视角'),
        h('ol', { className: 'ai-points' }, ...aiPersp.points.map((pt) => h('li', { html: renderRichText(pt) })))
      )
    : null;

  const unit3 = h(
    'section',
    { className: 'card block-card', 'data-testid': 'math-unit-3' },
    h(
      'div',
      { className: 'block-head' },
      h('h2', { className: 'block-title' }, h('span', { className: 'block-no' }, '三'), '解题步骤', ansBadge),
      h('div', { className: 'seg', role: 'group', 'aria-label': '解题步骤展示模式' }, fullModeBtn, relayModeBtn)
    ),
    h('div', { className: 'block-body' }, stepsContainer, relayBar, aiPerspEl)
  );
  renderSteps();
  rightBlocks.push(unit3);

  // ==================== 单元 4 · 决策链回写与病灶诊断（含 4 类执行失误细分） ====================
  const remedySection = createMistakeRemedySection(problemData, {
    title: '四 · 决策链回写与病灶诊断（病历 + 处方）',
    initialMistakes: saved.mistakes,
    initialDecision: saved.decisionLog,
    enableDecisionLog: true,
    onAddMistake: (entry) => {
      saved.mistakes.push(entry);
      persist();
    },
    onRemoveMistake: (_removed, idx) => {
      saved.mistakes.splice(idx, 1);
      persist();
    },
    onDecisionChange: (nextDec) => {
      saved.decisionLog = nextDec;
      persist();
    },
  });
  remedySection.el.setAttribute('data-testid', 'math-unit-4');
  rightBlocks.push(remedySection.el);

  // ==================== 单元 5 · 锚点复盘卡（当天回顾）+ 折叠进阶织网 ====================
  let allCardsOpen = false;
  let todayDone = false;
  const flipEls = [];

  const doneTodayBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-soft btn-sm',
      'data-testid': 'today-check-btn',
      onClick: async () => {
        await markTodayChecked(pid);
        todayDone = true;
        doneTodayBtn.textContent = '✓ 当天锚点回顾已完成';
        doneTodayBtn.disabled = true;
        toast('已完成当天锚点卡回顾！后续按第 2 天（60 秒检索）· 第 3 / 7 / 15 天推进 4 轮复习', 'ok', 3800);
        // 5 秒内可撤销；错过也可在错题详情页 / 复习列表点「撤销上次打卡」
        snackbar('已完成本次打卡', {
          actionLabel: '撤销',
          onAction: async () => {
            const res = await undoLastCheckin('problem', pid);
            if (res.ok) {
              todayDone = false;
              doneTodayBtn.textContent = '完成当天回顾打卡';
              doneTodayBtn.disabled = false;
              toast('已撤销上次打卡', 'ok');
            } else {
              toast('没有可撤销的打卡记录', 'info');
            }
          },
        });
      },
    },
    '完成当天回顾打卡'
  );

  const markCheckedAuto = () => {
    if (todayDone) return;
    todayDone = true;
    markTodayChecked(pid).catch(() => {});
    doneTodayBtn.textContent = '✓ 当天锚点回顾已完成';
    doneTodayBtn.disabled = true;
  };

  const toggleAllCardsBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      onClick: () => {
        allCardsOpen = !allCardsOpen;
        toggleAllCardsBtn.textContent = allCardsOpen ? '一键遮住全部反面' : '展开全部反面';
        flipEls.forEach((el) => el.classList.toggle('is-open', allCardsOpen));
        if (allCardsOpen) markCheckedAuto();
      },
    },
    '展开全部反面'
  );

  const anchorCardsGrid = h(
    'div',
    { className: 'rc-grid' },
    ...info.anchorCards.map((ac) => {
      const cardBtn = h(
        'button',
        {
          type: 'button',
          className: 'rc anchor-flip',
          onClick: () => {
            cardBtn.classList.toggle('is-open');
            markCheckedAuto();
          },
        },
        h('div', { className: 'rc-cat c-trigger' }, `正面 · 裸题信号${ac.topic ? `（${ac.topic}）` : ''}`),
        h('div', { className: 'rc-q', html: renderRichText(ac.signal) }),
        h('div', { className: 'rc-a', html: renderRichText(ac.tool) })
      );
      flipEls.push(cardBtn);
      return cardBtn;
    })
  );

  const advDetails = info.advanced && (info.advanced.horizontalLink || info.advanced.variantThink)
    ? h(
        'details',
        { className: 'fold math-adv-fold', 'data-testid': 'math-advanced-fold' },
        h('summary', null, '进阶（冲 130+ 可选）：横向串联织网 & 出题人变题思考'),
        h(
          'div',
          { className: 'fold-body stack', style: { gap: '8px', paddingTop: '8px' } },
          info.advanced.horizontalLink
            ? h('div', { className: 'math-adv-item', html: renderRichText(`**横向串联（它和以前学过的什么是一回事？）**：${info.advanced.horizontalLink}`) })
            : null,
          info.advanced.variantThink
            ? h('div', { className: 'math-adv-item', html: renderRichText(`**变题思考（出题人算子）**：${info.advanced.variantThink}`) })
            : null
        )
      )
    : null;

  const unit5 = h(
    'section',
    { className: 'card block-card', 'data-testid': 'math-unit-5' },
    h(
      'div',
      { className: 'block-head' },
      h('h2', { className: 'block-title' }, h('span', { className: 'block-no' }, '五'), '锚点复盘卡（当天回顾）'),
      h('div', { className: 'row', style: { gap: '8px' } }, doneTodayBtn, toggleAllCardsBtn)
    ),
    h(
      'div',
      { className: 'block-body' },
      h('p', { className: 'muted', style: { fontSize: '13px', marginBottom: '12px' } }, '正面只放剥离章节名的「裸信号」，点击翻看反面「工具 + 公式 + 止损」。卡片已自动汇入「认知自测本 → 触发信号表」，支持筛选与 A4 打印。'),
      anchorCardsGrid,
      advDetails
    )
  );
  rightBlocks.push(unit5);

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
