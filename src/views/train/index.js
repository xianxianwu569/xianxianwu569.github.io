/**
 * V1.6「今日训练台」对称 4 栏双轨科学复习引擎
 *
 * 1. `today_flash` — 当天快刷（仅汇总今日新学/新录：语文 | 物理 | 数学分科切换）
 * 2. `memory_4r`   — 4 轮记忆复习（1/3/7/15 天相对间隔：物理 | 数学 | 语文严格隔离，无全部混排）
 * 3. `blind`       — 裸题快辨 · 3 轮（1/7/30 天相对间隔 + 星级分道 + 第 3 轮做错降档回第 2 轮 + 考前 15 天加速 + 自由异法混排）
 * 4. `action`      — 动作特训（审题转译 | 首步破题 | 单点连击 + A4 2×3 画图纸 | 坑点狙击）
 */
import { h, clear } from '../../core/dom.js';
import { preserveScroll } from '../../core/scroll-guard.js';
import { db } from '../../core/db.js';
import { bus } from '../../core/bus.js';
import { settings } from '../../core/settings.js';
import { renderRichText } from '../../core/tex.js';
import { getReservePool } from '../../core/reserve-bank.js';
import { resolveProblemStemImages } from '../../core/image-resolver.js';
import { loadUnifiedLedger } from '../../core/weakness-stats.js';
import { getSubjectDictionary, normalizeSubjectKey } from '../../core/taxonomy-dictionary.js';
import { passPoint, failPoint, deleteClassicalPoint } from '../../core/classical.js';
import { triggerSystemPrint, openStandalonePrintWindow } from '../../core/print-engine.js';
import { createRelayMaskState } from '../../core/mistake-card.js';
import { fmtDate } from '../../core/review.js';
import {
  readExamSprintFromSettings,
  commitV16RetrievalOutcome,
  commitRelativeMemoryCard,
} from '../../core/dual-track-review.js';
import { undoLastCheckin } from '../../core/review-undo.js';
import { snackbar } from '../../components/snackbar.js';
import {
  BLIND_TIMER_SECONDS,
  TRAIN_TIMER_PRESETS,
  getRecommendedBlindTimerSeconds,
  getRecommendedActionTimerSeconds,
  createManualTimerController,
  formatCountdown,
  buildHeterogeneousMixBatch,
  selectActionDrillBatch,
  filterSelectedActionItems,
  buildTodayFlashQueues,
  buildFourRoundMemoryQueues,
  buildRetrievalRoundQueues,
  buildActionSubtabCards,
  loadActionStuckMap,
  setActionStuckState,
  commitPartialDrillSession,
  buildActionSheet2x3PrintHtml,
  safeTruncateRichText,
  renderHighlightedStemHtml,
} from '../../core/train-engine.js';
import { openQuickCaptureModal } from '../../components/quick-capture-modal.js?v=36';
import { openDeleteConfirmModal } from '../../components/modal.js';
import { openLightbox } from '../../components/lightbox.js';
import { toast } from '../../components/toast.js';

function parseHashQuery() {
  const raw = location.hash || '';
  const qIdx = raw.indexOf('?');
  if (qIdx === -1) return {};
  const params = new URLSearchParams(raw.slice(qIdx + 1));
  const out = {};
  for (const [k, v] of params.entries()) out[k] = v;
  return out;
}

function inferSubjectForKey(key) {
  const k = String(key || '').trim();
  if (!k) return null;
  for (const subj of ['physics', 'math']) {
    const dict = getSubjectDictionary(subj);
    if (!dict) continue;
    if (Array.isArray(dict.supportModels) && dict.supportModels.includes(k)) return subj;
    if (Array.isArray(dict.topics) && dict.topics.some((t) => t.name === k || (Array.isArray(t.leadModels) && t.leadModels.includes(k)))) {
      return subj;
    }
  }
  return null;
}

export const TRAIN_MODE_DEFS = Object.freeze([
  { key: 'today_flash', title: '当天快刷', sub: '今日新录速刷 · 语 / 物 / 数' },
  { key: 'memory_4r', title: '4 轮记忆复习', sub: '1 / 3 / 7 / 15 天 · 三科严格隔离' },
  { key: 'blind', title: '裸题快辨 · 3 轮', sub: '1 / 7 / 30 天脱敏 · 异法混排' },
  { key: 'action', title: '动作特训', sub: '转译 · 首步 · 单点连击 · 狙击' },
]);

const ACTION_SUBTABS = Object.freeze([
  { key: 'translate', label: '审题转译' },
  { key: 'first_step', label: '首步破题' },
  { key: 'single_drill', label: '单点连击' },
  { key: 'pitfall_sniper', label: '坑点狙击' },
]);

export async function renderTrainView(rootEl, routeParams = {}) {
  const query = parseHashQuery();
  const rawInitMode = query.mode || routeParams.mode || 'today_flash';
  const mappedMode =
    rawInitMode === 'science_a' || rawInitMode === 'flashcard' || rawInitMode === 'today_flash'
      ? 'today_flash'
      : rawInitMode === 'chinese_review' || rawInitMode === 'memory_4r'
        ? 'memory_4r'
        : rawInitMode === 'mix' || rawInitMode === 'blind'
          ? 'blind'
          : rawInitMode === 'action'
            ? 'action'
            : 'today_flash';

  let disposed = false;
  let activeTimer = null;
  let activeTimerCtrl = null;
  let activeKeyHandler = null;
  const blobUrls = [];

  function stopTimer() {
    if (activeTimer) {
      clearInterval(activeTimer);
      activeTimer = null;
    }
    if (activeTimerCtrl) {
      activeTimerCtrl.stop();
      activeTimerCtrl = null;
    }
  }

  /** 创建待开始门禁卡片（首屏不自动计时、题目待揭晓，展示题数、推荐限时、档位切换与「开始计时训练 →」） */
  function createReadyGateCard({
    kicker = '计时训练准备中',
    title = '准备就绪后点击开始计时',
    subtitle = '',
    countText = '',
    recommendedSeconds = 60,
    recommendReason = '',
    selectedLimit = null,
    onSelectLimit = null,
    onStart = null,
    secondaryBtn = null,
  }) {
    const curLimit = selectedLimit === null || selectedLimit === undefined ? recommendedSeconds : selectedLimit;
    const recLabel = recommendedSeconds === 0 ? '不限时' : `${recommendedSeconds} 秒`;
    return h(
      'article',
      { className: 'card tr-exam-card tr-ready-gate', 'data-testid': 'train-ready-gate' },
      h('div', { className: 'tr-ready-kicker' }, kicker),
      h('h2', { className: 'tr-ready-title' }, title),
      subtitle ? h('p', { className: 'tr-ready-sub muted' }, subtitle) : null,
      h(
        'div',
        { className: 'tr-ready-meta-row' },
        countText ? h('span', { className: 'pill pill-pine', 'data-testid': 'train-ready-count' }, countText) : null,
        h(
          'span',
          { className: 'qc-meta-pill is-amber', 'data-testid': 'train-ready-recommended' },
          `推荐限时：${recLabel}${recommendReason ? `（${recommendReason}）` : ''}`
        )
      ),
      h(
        'div',
        { className: 'tr-preset-row', role: 'group', 'aria-label': '选择单题限时档位', 'data-testid': 'train-timer-presets' },
        h('span', { className: 'tr-preset-lbl' }, '计时档位：'),
        ...TRAIN_TIMER_PRESETS.map((p) =>
          h(
            'button',
            {
              type: 'button',
              className: `tr-preset-pill${curLimit === p.seconds ? ' is-on' : ''}`,
              'aria-pressed': String(curLimit === p.seconds),
              'data-testid': `timer-preset-${p.seconds}`,
              onClick: () => onSelectLimit?.(p.seconds),
            },
            p.label
          )
        )
      ),
      h(
        'div',
        { className: 'tr-ready-actions' },
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary tr-start-btn',
            'data-testid': 'train-start-btn',
            onClick: () => onStart?.(curLimit),
          },
          '开始计时训练 →'
        ),
        secondaryBtn || null
      )
    );
  }

  /** 创建答题中的计时器控件（手动启动后走表 + 档位快切 + 暂停/继续 + 超时不锁死） */
  function createLiveTimerBar({ limitSeconds = 60, testId = 'blind-timer', onLimitChange = null } = {}) {
    stopTimer();
    const timerText = h('span', { className: 'tr-timer-num', 'data-testid': testId }, formatCountdown(limitSeconds));
    const pauseBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-ghost btn-sm tr-pause-btn',
        'data-testid': 'timer-pause-btn',
        onClick: () => {
          ctrl.togglePause();
        },
      },
      '暂停'
    );
    const presetSel = h(
      'select',
      {
        className: 'select tr-timer-preset-sel',
        'aria-label': '快速切换限时档位',
        'data-testid': 'timer-live-preset-select',
        onChange: () => {
          const next = Number(presetSel.value);
          ctrl.setLimit(next);
          onLimitChange?.(next);
        },
      },
      ...TRAIN_TIMER_PRESETS.map((p) =>
        h('option', { value: String(p.seconds), selected: p.seconds === limitSeconds }, p.label)
      )
    );

    const applySnap = (snap) => {
      timerText.textContent = snap.displayText;
      timerText.classList.toggle('is-urgent', snap.isUrgent);
      timerText.classList.toggle('is-overtime', snap.isOvertime);
      timerText.classList.toggle('is-paused', snap.paused);
      pauseBtn.textContent = snap.paused ? '继续' : '暂停';
    };

    const ctrl = createManualTimerController({
      limitSeconds,
      onTick: applySnap,
    });
    activeTimerCtrl = ctrl;
    applySnap(ctrl.getState());

    const el = h(
      'div',
      { className: 'tr-timer-cluster', 'data-testid': 'train-timer-cluster' },
      presetSel,
      h('div', { className: 'tr-timer-box' }, timerText),
      pauseBtn
    );

    return {
      el,
      ctrl,
      start: () => ctrl.start(limitSeconds),
      stop: () => {
        ctrl.stop();
        if (activeTimerCtrl === ctrl) activeTimerCtrl = null;
      },
    };
  }

  function clearKeyHandler() {
    if (activeKeyHandler) {
      document.removeEventListener('keydown', activeKeyHandler);
      activeKeyHandler = null;
    }
  }

  const [allProblems, allCards, allImages, allReviews, allClassicalPoints, reserveAll, initLedger] = await Promise.all([
    db.getAll('problems').catch(() => []),
    db.getAll('cards').catch(() => []),
    db.getAll('images').catch(() => []),
    db.getAll('reviews').catch(() => []),
    db.getAll('classicalPoints').catch(() => []),
    getReservePool().catch(() => []),
    loadUnifiedLedger().catch(() => ({ secondaryWarnings: [], byTag: new Map(), threshold: 3 })),
  ]);
  if (disposed) return () => {};

  let ledger = initLedger;
  const fgProblems = allProblems.filter((p) => p?.isReserve !== true && p?.sourceArchiveOnly !== true && p?.mistakeCardExt?.sourceArchiveOnly !== true);
  const imgByProb = new Map();
  for (const im of allImages) {
    if (!im?.blob || !im.problemId || im.role === 'answer') continue;
    const url = URL.createObjectURL(im.blob);
    blobUrls.push(url);
    if (!imgByProb.has(im.problemId)) imgByProb.set(im.problemId, []);
    imgByProb.get(im.problemId).push({ src: url, name: im.name || '原题图' });
  }
  const probById = new Map(allProblems.map((p) => [p.id, p]));
  function resolveBlindImages(blindObj) {
    if (!blindObj) return [];
    if (blindObj.sourceKind === 'foreground') {
      const uploaded = imgByProb.get(blindObj.id) || [];
      const rec = probById.get(blindObj.id);
      return resolveProblemStemImages(rec || { id: blindObj.id, stemImages: blindObj.images }, { uploadedImages: uploaded, reservePool: reserveAll });
    }
    return (Array.isArray(blindObj.images) ? blindObj.images : []).map((im) => ({
      src: typeof im === 'string' ? im : im?.src || '',
      name: (typeof im === 'object' && im?.name) ? im.name : '原题图',
    })).filter((im) => im.src);
  }

  const inferredInitSubject = query.subject === 'math'
    ? 'math'
    : query.subject === 'physics'
      ? 'physics'
      : (inferSubjectForKey(query.model || query.action) || 'physics');

  let todayQueues = buildTodayFlashQueues({
    cards: allCards,
    problems: allProblems,
    classicalPoints: allClassicalPoints,
  });
  let memoryQueues = buildFourRoundMemoryQueues({
    cards: allCards,
    problems: allProblems,
    classicalPoints: allClassicalPoints,
  });

  const defaultTodaySubj =
    todayQueues.counts.chinese > 0 ? 'chinese'
      : todayQueues.counts.physics > 0 ? 'physics'
        : todayQueues.counts.math > 0 ? 'math'
          : 'chinese';

  const defaultMemSubj =
    rawInitMode === 'chinese_review' || query.subject === 'chinese'
      ? 'chinese'
      : query.subject === 'math'
        ? 'math'
        : query.subject === 'physics'
          ? 'physics'
          : memoryQueues.counts.physics > 0
            ? 'physics'
            : memoryQueues.counts.math > 0
              ? 'math'
              : 'chinese';

  const state = {
    mode: mappedMode,
    // 栏 1：当天快刷分科
    todaySubject: defaultTodaySubj, // 'chinese' | 'physics' | 'math'
    // 栏 2：4 轮记忆复习分科（严格隔离，绝无 all）
    memorySubject: defaultMemSubj, // 'physics' | 'math' | 'chinese'
    // 栏 3：裸题快辨 · 3 轮
    blindSubject: inferredInitSubject, // 'physics' | 'math'
    blindTab: rawInitMode === 'mix' || Boolean(query.model) ? 'mix' : 'r1', // 'r1' | 'r2' | 'r3' | 'mix'
    examSprint: readExamSprintFromSettings(),
    mixTopic: '',
    mixModel: query.model || '',
    mixExclude: [],
    // 栏 4：动作特训 4 大子栏
    actionSubTab: query.action ? 'single_drill' : (ACTION_SUBTABS.some((s) => s.key === query.sub) ? query.sub : 'translate'),
    actionSubject: inferredInitSubject,
    actionOnlyStuck: false,
    actionName: query.action || '',
    actionMaxDiff: 5,
    actionExclude: [],
    actionBatch: null,
    actionSelected: new Set(),
    actionScopeKey: '',
    translateIdx: 0,
    translateStats: { fast: 0, stuck: 0, totalMs: 0, count: 0 },
    firstStepIdx: 0,
    sniperIdx: 0,
    // 手动计时门禁态与档位覆盖（切 Tab / 切换子栏自动重置为待开始，绝不自动走表）
    blindTimerOverride: null, // null = 按星级自动推荐(★1-3:60s, ★4-5:90s)，或 45/60/90/120/0
    actionStarted: { translate: false, first_step: false, pitfall_sniper: false, single_drill: false },
    singleDrillPrintOnly: false,
    actionTimerOverride: { translate: null, first_step: null, pitfall_sniper: null, single_drill: null },
  };

  function resetActionGates() {
    state.actionStarted = { translate: false, first_step: false, pitfall_sniper: false, single_drill: false };
    state.singleDrillPrintOnly = false;
  }

  function ensureDefaultsForSubject(subjKey) {
    const dict = getSubjectDictionary(subjKey) || getSubjectDictionary('physics');
    if (!state.actionName || !dict.supportModels.includes(state.actionName)) {
      state.actionName = dict.supportModels[0] || '';
    }
    if (state.mixModel) {
      const hitTopic = dict.topics.find((t) => t.leadModels.includes(state.mixModel));
      if (hitTopic) state.mixTopic = hitTopic.name;
    }
    if (!state.mixTopic || !dict.topics.some((t) => t.name === state.mixTopic)) {
      state.mixTopic = dict.topics[0]?.name || '';
    }
    const topicObj = dict.topics.find((t) => t.name === state.mixTopic) || dict.topics[0];
    if (!state.mixModel || !topicObj?.leadModels.includes(state.mixModel)) {
      state.mixModel = topicObj?.leadModels[0] || '';
    }
  }
  ensureDefaultsForSubject(state.actionSubject);

  const modeBar = h('div', { className: 'tr-mode-grid', role: 'tablist', 'aria-label': '今日训练动作' });
  const warnBar = h('div', { className: 'tr-warn-host' });
  const stageHost = h('div', { className: 'tr-stage', 'data-testid': 'train-stage' });

  function getRetrievalSummaryCount() {
    const pQ = buildRetrievalRoundQueues({ problems: allProblems, reviews: allReviews, reservePool: [], subject: 'physics', examSprint: state.examSprint });
    const mQ = buildRetrievalRoundQueues({ problems: allProblems, reviews: allReviews, reservePool: [], subject: 'math', examSprint: state.examSprint });
    return pQ.counts.r1Due + pQ.counts.r2Due + pQ.counts.r3Due + mQ.counts.r1Due + mQ.counts.r2Due + mQ.counts.r3Due;
  }

  function renderModeBar() {
    clear(modeBar);
    const blindDueCount = getRetrievalSummaryCount();
    for (const m of TRAIN_MODE_DEFS) {
      const on = state.mode === m.key;
      const badgeNum =
        m.key === 'today_flash' ? todayQueues.counts.total
          : m.key === 'memory_4r' ? memoryQueues.counts.totalDue
            : m.key === 'blind' ? blindDueCount
              : null;
      modeBar.appendChild(
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            className: `tr-mode-card${on ? ' is-on' : ''}`,
            'aria-selected': String(on),
            'data-testid': `train-mode-${m.key}`,
            onClick: () => {
              stopTimer();
              clearKeyHandler();
              resetActionGates();
              state.mode = m.key;
              renderModeBar();
              renderStage();
            },
          },
          h(
            'div',
            { className: 'tr-mode-top' },
            h('strong', { className: 'tr-mode-title' }, m.title),
            badgeNum !== null
              ? h('span', { className: `tr-mode-badge${badgeNum > 0 ? ' has-num' : ''}`, 'data-testid': `train-badge-${m.key}` }, String(badgeNum))
              : null
          ),
          h('span', { className: 'tr-mode-sub' }, m.sub)
        )
      );
    }
  }

  function renderGlobalWarnings() {
    clear(warnBar);
    const warnings = ledger.secondaryWarnings || [];
    if (!warnings.length) return;
    const top = warnings[0];
    warnBar.appendChild(
      h(
        'div',
        { className: 'mb-exposure-banner tr-global-warn', role: 'status', 'data-testid': 'train-global-warn' },
        h(
          'div',
          { className: 'mb-exposure-text' },
          h('span', { className: 'mb-exposure-dot' }, '●'),
          h(
            'span',
            null,
            h('strong', null, `二次暴露预警（累计 ≥ ${ledger.threshold} 次）：`),
            warnings.slice(0, 3).map((w) => `【${w.key}】${w.totalCount} 次`).join(' · ')
          )
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            'data-testid': 'train-gen-action-pack',
            onClick: () => {
              stopTimer();
              clearKeyHandler();
              const inferred = inferSubjectForKey(top.key) || 'physics';
              state.mode = 'action';
              state.actionSubTab = 'single_drill';
              state.actionSubject = inferred;
              state.actionName = top.key;
              state.actionBatch = null;
              ensureDefaultsForSubject(inferred);
              renderModeBar();
              renderStage();
            },
          },
          `一键生成「${top.key}」6 题专项动作包 →`
        )
      )
    );
  }

  async function reloadDataFromDb() {
    const [freshProblems, freshCards, freshReviews, freshClassicalPts, freshLedger] = await Promise.all([
      db.getAll('problems').catch(() => allProblems),
      db.getAll('cards').catch(() => allCards),
      db.getAll('reviews').catch(() => allReviews),
      db.getAll('classicalPoints').catch(() => allClassicalPoints),
      loadUnifiedLedger().catch(() => ledger),
    ]);
    if (disposed) return;
    allProblems.splice(0, allProblems.length, ...freshProblems);
    allCards.splice(0, allCards.length, ...freshCards);
    allReviews.splice(0, allReviews.length, ...freshReviews);
    allClassicalPoints.splice(0, allClassicalPoints.length, ...freshClassicalPts);
    fgProblems.splice(0, fgProblems.length, ...allProblems.filter((p) => p?.isReserve !== true));
    ledger = freshLedger;
    todayQueues = buildTodayFlashQueues({
      cards: allCards,
      problems: allProblems,
      classicalPoints: allClassicalPoints,
    });
    memoryQueues = buildFourRoundMemoryQueues({
      cards: allCards,
      problems: allProblems,
      classicalPoints: allClassicalPoints,
    });
    renderModeBar();
    renderGlobalWarnings();
  }

  /* =====================================================================
     栏 1：当天快刷（仅今天新学/新录：语文 | 物理 | 数学）
     ===================================================================== */
  function renderTodayFlashStage() {
    const flipped = new Set();

    const subBar = h(
      'div',
      { className: 'card card-pad row-between tr-sci-bar', 'data-testid': 'train-today-flash-stage' },
      h(
        'div',
        { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
        h(
          'div',
          { className: 'qc-pill-group', role: 'tablist', 'aria-label': '当天快刷分科' },
          ...[
            ['chinese', `语文 (${todayQueues.counts.chinese})`],
            ['physics', `物理 (${todayQueues.counts.physics})`],
            ['math', `数学 (${todayQueues.counts.math})`],
          ].map(([k, lbl]) =>
            h(
              'button',
              {
                type: 'button',
                role: 'tab',
                className: `qc-pill${state.todaySubject === k ? ' is-on' : ''}`,
                'aria-selected': String(state.todaySubject === k),
                'data-testid': `today-subj-${k}`,
                onClick: () => {
                  state.todaySubject = k;
                  renderStage();
                },
              },
              lbl
            )
          )
        ),
        h('span', { className: 'muted', style: { fontSize: '12.5px' } }, '仅汇总今日新筛文言文核心考点与今日新录理数 A 类概念')
      )
    );

    const grid = h('div', { className: 'tr-fc-grid' });

    const drawGrid = () => {
      clear(grid);
      if (state.todaySubject === 'chinese') {
        const list = todayQueues.chinese;
        if (!list.length) {
          grid.appendChild(
            h(
              'div',
              { className: 'card empty-card', style: { gridColumn: '1 / -1' } },
              h('h2', null, '今日语文快刷已清空'),
              h('p', null, '通过右上角「+ 录入」录入文言文后，新筛文言文核心考点会自动出现在这里。'),
              h('a', { href: '#/read/study', className: 'btn btn-outline' }, '前往语文精读室 →')
            )
          );
          return;
        }
        for (const item of list) {
          const isOpen = flipped.has(item.id);
          const pt = item.pt;
          grid.appendChild(
            h(
              'article',
              { className: `tr-cn-card${isOpen ? ' is-open' : ''}`, 'data-testid': 'today-classical-card' },
              h(
                'div',
                { className: 'row-between tr-card-head-row' },
                h('span', { className: 'tr-cn-term-badge' }, `「${pt.term}」`),
                h(
                  'div',
                  { className: 'row tr-card-head-right', style: { gap: '8px', alignItems: 'center' } },
                  isOpen
                    ? h('a', { href: pt.passageId ? `#/read/study?id=${encodeURIComponent(pt.passageId)}` : '#/read/study', className: 'tr-cn-source-link' }, '查看出处')
                    : h('span', { className: 'muted', style: { fontSize: '11.5px' } }, '今日文言考点'),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tr-card-del-btn',
                      'data-testid': 'today-card-delete-btn',
                      'aria-label': `删除文言考点 ${pt.term}`,
                      title: '删除该文言考点（写墓碑防回弹）',
                      onClick: (e) => {
                        e.stopPropagation();
                        openDeleteConfirmModal({
                          title: '删除这张文言考点卡？',
                          targetName: `「${pt.term}」${pt.sentence ? ` — ${pt.sentence.slice(0, 18)}` : ''}`,
                          message: '删除后将彻底移出当天快刷、4 轮记忆复习与认知自测本，并写入同步墓碑（多端同步不回弹）。',
                          onConfirm: async () => {
                            await deleteClassicalPoint(pt.id, { confirmed: true });
                            flipped.delete(item.id);
                            await reloadDataFromDb();
                            toast(`已删除文言考点「${pt.term}」（已写墓碑防回弹）`, 'ok');
                            preserveScroll(() => renderStage());
                          },
                        });
                      },
                    },
                    '删除'
                  )
                )
              ),
              h('div', { className: 'tr-cn-sentence' }, pt.sentence || pt.term),
              isOpen
                ? h(
                    'div',
                    { className: 'tr-cn-meaning' },
                    h('div', null, h('strong', null, '释义：'), pt.meaning || '—'),
                    pt.misconception ? h('div', { className: 'muted', style: { fontSize: '12px', marginTop: '3px' } }, `易错：${pt.misconception}`) : null
                  )
                : h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => { flipped.add(item.id); drawGrid(); } }, '揭晓释义'),
              isOpen
                ? h(
                    'div',
                    { className: 'row', style: { justifyContent: 'flex-end', gap: '6px' } },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn-outline btn-sm',
                        onClick: async () => {
                          await failPoint(pt.id);
                          flipped.delete(item.id);
                          await reloadDataFromDb();
                          toast('已标记卡壳，保留在快刷队列', 'info');
                          renderStage();
                        },
                      },
                      '✗ 卡壳'
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn-primary btn-sm',
                        onClick: async () => {
                          await passPoint(pt.id);
                          flipped.delete(item.id);
                          await reloadDataFromDb();
                          toast('✓ 已完成当天快刷，排入 4 轮记忆复习', 'ok');
                          snackbar('已完成文言考点快刷', {
                            actionLabel: '撤销',
                            onAction: async () => {
                              const u = await undoLastCheckin('classical', pt.id);
                              if (u.ok) { await reloadDataFromDb(); renderStage(); }
                            },
                          });
                          renderStage();
                        },
                      },
                      '✓ 记住了'
                    )
                  )
                : null
            )
          );
        }
        return;
      }

      // 物理 / 数学 今日新录 A 类概念卡
      const sciList = state.todaySubject === 'math' ? todayQueues.math : todayQueues.physics;
      const subjLbl = state.todaySubject === 'math' ? '数学' : '物理';
      if (!sciList.length) {
        grid.appendChild(
          h(
            'div',
            { className: 'card empty-card', style: { gridColumn: '1 / -1' } },
            h('h2', null, `今日暂无新录${subjLbl}概念卡`),
            h('p', null, `点右上角「+ 录入 → ${subjLbl} → A · 概念公式」录入后，会自动汇总到今日当天快刷。`)
          )
        );
        return;
      }

      for (const c of sciList) {
        const isOpen = flipped.has(c.id);
        grid.appendChild(
          h(
            'article',
            { className: `card tr-fc-card${isOpen ? ' is-open' : ''}`, 'data-testid': 'today-sci-card' },
            h(
              'div',
              { className: 'row-between tr-card-head-row' },
              h('span', { className: 'mb-lead-pill' }, c.leadModel || c.topic || `${subjLbl}概念`),
              h(
                'div',
                { className: 'row tr-card-head-right', style: { gap: '8px', alignItems: 'center' } },
                h('span', { className: 'muted', style: { fontSize: '11.5px' } }, '今日新录 · A 类概念'),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tr-card-del-btn',
                    'data-testid': 'today-card-delete-btn',
                    'aria-label': `删除${subjLbl}概念卡`,
                    title: '删除该知识点卡（写墓碑防回弹）',
                    onClick: (e) => {
                      e.stopPropagation();
                      const label = String(c.q || c.leadModel || `${subjLbl}概念卡`).replace(/\$+/g, '').slice(0, 32);
                      openDeleteConfirmModal({
                        title: '删除这张知识点卡？',
                        targetName: label,
                        message: '删除后将彻底移出当天快刷、4 轮记忆复习与认知自测本，并写入同步墓碑（多端同步不回弹）。',
                        onConfirm: async () => {
                          await db.deleteCard(c.id, { confirmed: true });
                          flipped.delete(c.id);
                          await reloadDataFromDb();
                          toast('已删除该知识点卡（已写墓碑防回弹）', 'ok');
                          preserveScroll(() => renderStage());
                        },
                      });
                    },
                  },
                  '删除'
                )
              )
            ),
            h('div', { className: 'tr-fc-q', html: renderRichText(c.q) }),
            isOpen
              ? h('div', { className: 'tr-fc-a', html: renderRichText(c.a) })
              : h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => { flipped.add(c.id); drawGrid(); } }, '揭晓答案'),
            isOpen
              ? h(
                  'div',
                  { className: 'row', style: { justifyContent: 'flex-end', gap: '6px' } },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-outline btn-sm',
                      onClick: async () => {
                        await commitRelativeMemoryCard(c.id, 'fail');
                        flipped.delete(c.id);
                        await reloadDataFromDb();
                        toast('卡壳，明天第 1 轮优先重刷', 'info');
                        renderStage();
                      },
                    },
                    '✗ 卡壳'
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-primary btn-sm',
                      onClick: async () => {
                        const res = await commitRelativeMemoryCard(c.id, 'pass');
                        flipped.delete(c.id);
                        await reloadDataFromDb();
                        toast(res?.graduated ? '已完成全部 4 轮记忆归档' : `✓ 已进入 4 轮记忆复习（+${res?.nextIntervalDays || 3} 天后复刷）`, 'ok');
                        snackbar('已完成概念卡打卡', {
                          actionLabel: '撤销',
                          onAction: async () => {
                            const u = await undoLastCheckin('card', c.id);
                            if (u.ok) { await reloadDataFromDb(); renderStage(); }
                          },
                        });
                        renderStage();
                      },
                    },
                    '✓ 记住了'
                  )
                )
              : null
          )
        );
      }
    };

    drawGrid();
    stageHost.appendChild(h('div', { className: 'stack', style: { gap: '14px' } }, subBar, grid));
  }

  /* =====================================================================
     栏 2：4 轮记忆复习（1 / 3 / 7 / 15 天 · 物理 | 数学 | 语文严格隔离，无全部混排）
     ===================================================================== */
  function renderMemory4RStage() {
    const flipped = new Set();

    const subBar = h(
      'div',
      { className: 'card card-pad row-between tr-sci-bar', 'data-testid': 'train-memory-4r-stage' },
      h(
        'div',
        { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
        h(
          'div',
          { className: 'qc-pill-group', role: 'tablist', 'aria-label': '4 轮记忆学科严格隔离', 'data-testid': 'memory-subject-pills' },
          ...[
            ['physics', `物理 (${memoryQueues.counts.physics})`],
            ['math', `数学 (${memoryQueues.counts.math})`],
            ['chinese', `语文 (${memoryQueues.counts.chinese})`],
          ].map(([k, lbl]) =>
            h(
              'button',
              {
                type: 'button',
                role: 'tab',
                className: `qc-pill${state.memorySubject === k ? ' is-on' : ''}`,
                'aria-selected': String(state.memorySubject === k),
                'data-testid': `memory-subj-${k}`,
                onClick: () => {
                  state.memorySubject = k;
                  renderStage();
                },
              },
              lbl
            )
          )
        ),
        h('span', { className: 'muted', style: { fontSize: '12.5px' } }, '1 / 3 / 7 / 15 天相对间隔背记轨 · 仅收纳理数 A 类概念与文言核心考点')
      ),
      h('a', { href: '#/library/cards', className: 'btn btn-outline btn-sm' }, '打开认知自测本 →')
    );

    const grid = h('div', { className: state.memorySubject === 'chinese' ? 'tr-cn-grid' : 'tr-fc-grid' });

    const drawGrid = () => {
      clear(grid);
      if (state.memorySubject === 'chinese') {
        const pts = memoryQueues.chinese;
        if (!pts.length) {
          grid.appendChild(
            h(
              'div',
              { className: 'card empty-card', style: { gridColumn: '1 / -1' } },
              h('h2', null, '当前无待背文言核心考点'),
              h('p', null, '通过右上角「+ 录入 → 文言文」自动筛出核心考点后，将按 1 / 3 / 7 / 15 天平铺在这里。')
            )
          );
          return;
        }
        // 彻底去掉按文章名切分的大标题分组条，干净网格平铺；仅翻转揭晓后角落显示极小「查看出处」链接
        for (const pt of pts.slice(0, 24)) {
          const isOpen = flipped.has(pt.id);
          const r = Number(pt.round) || 0;
          const tot = Number(pt.totalRounds) || 4;
          grid.appendChild(
            h(
              'article',
              { className: `tr-cn-card${isOpen ? ' is-open' : ''}`, 'data-testid': 'tr-cn-card' },
              h(
                'div',
                { className: 'row-between' },
                h('span', { className: 'tr-cn-term-badge' }, `「${pt.term}」`),
                h(
                  'div',
                  { className: 'row', style: { gap: '6px', alignItems: 'center' } },
                  isOpen
                    ? h('a', { href: pt.passageId ? `#/read/study?id=${encodeURIComponent(pt.passageId)}` : '#/read/study', className: 'tr-cn-source-link', 'data-testid': 'cn-card-source-link' }, '查看出处')
                    : h('span', { className: 'muted', style: { fontSize: '11.5px' } }, `${pt.day0Done ? `${r}/${tot} 轮` : '第 1 轮待测'}${pt.nextDue ? ` · ${fmtDate(pt.nextDue)}` : ''}`),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tr-card-del-btn',
                      'data-testid': 'memory-card-delete-btn',
                      'aria-label': `删除文言考点 ${pt.term}`,
                      title: '永久删除此文言考点卡（带墓碑防回弹）',
                      onClick: (e) => {
                        e.stopPropagation();
                        openDeleteConfirmModal({
                          title: '删除这张文言考点卡？',
                          targetName: `「${pt.term}」${pt.sentence ? ` — ${pt.sentence.slice(0, 18)}` : ''}`,
                          message: '删除后将彻底移出 4 轮记忆复习、当天快刷与认知自测本，并写入同步墓碑（多端同步不回弹）。',
                          onConfirm: async () => {
                            await deleteClassicalPoint(pt.id, { confirmed: true });
                            flipped.delete(pt.id);
                            await reloadDataFromDb();
                            toast('已删除该文言考点（带墓碑防回弹）', 'ok');
                            preserveScroll(() => renderStage());
                          },
                        });
                      },
                    },
                    '删除'
                  )
                )
              ),
              h('div', { className: 'tr-cn-sentence' }, pt.sentence || pt.term),
              isOpen
                ? h(
                    'div',
                    { className: 'tr-cn-meaning' },
                    h('div', null, h('strong', null, '释义：'), pt.meaning || '—'),
                    pt.misconception ? h('div', { className: 'muted', style: { fontSize: '12px', marginTop: '3px' } }, `易错：${pt.misconception}`) : null
                  )
                : h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => { flipped.add(pt.id); drawGrid(); } }, '揭晓释义'),
              isOpen
                ? h(
                    'div',
                    { className: 'row', style: { justifyContent: 'flex-end', gap: '6px' } },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn-outline btn-sm',
                        onClick: async () => {
                          await failPoint(pt.id);
                          flipped.delete(pt.id);
                          await reloadDataFromDb();
                          toast('卡壳，已退回重练', 'info');
                          renderStage();
                        },
                      },
                      '✗ 卡壳'
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn-primary btn-sm',
                        onClick: async () => {
                          await passPoint(pt.id);
                          flipped.delete(pt.id);
                          await reloadDataFromDb();
                          toast('✓ 已推进 4 轮记忆轨进度', 'ok');
                          snackbar('已完成文言 4 轮记忆打卡', {
                            actionLabel: '撤销',
                            onAction: async () => {
                              const u = await undoLastCheckin('classical', pt.id);
                              if (u.ok) { await reloadDataFromDb(); renderStage(); }
                            },
                          });
                          renderStage();
                        },
                      },
                      '✓ 记住了'
                    )
                  )
                : null
            )
          );
        }
        return;
      }

      // 物理 / 数学 A 类知识点 4 轮记忆卡
      const list = state.memorySubject === 'math' ? memoryQueues.math : memoryQueues.physics;
      const subjLabel = state.memorySubject === 'math' ? '数学' : '物理';
      if (!list.length) {
        grid.appendChild(
          h(
            'div',
            { className: 'card empty-card', style: { gridColumn: '1 / -1' } },
            h('h2', null, `当前无待背${subjLabel} A 类概念卡`),
            h('p', null, `通过右上角「+ 录入 → ${subjLabel} → A · 概念公式」即可 0 AI 录入 4 轮记忆轨。`)
          )
        );
        return;
      }

      for (const c of list.slice(0, 20)) {
        const isOpen = flipped.has(c.id);
        const cRound = Number(c.round) || 0;
        const cTotal = Number(c.totalRounds) || 4;
        const dueTip = c.nextDue ? ` · 下次 ${fmtDate(c.nextDue)}` : '';

        grid.appendChild(
          h(
            'article',
            { className: `card tr-fc-card${isOpen ? ' is-open' : ''}`, 'data-testid': 'a-flashcard-item', dataset: { subject: state.memorySubject } },
            h(
              'div',
              { className: 'row-between' },
              h(
                'div',
                { className: 'row', style: { gap: '6px' } },
                h('span', { className: 'pill pill-pine' }, subjLabel),
                h('span', { className: 'mb-lead-pill' }, c.leadModel || c.topic || '概念公式')
              ),
              h(
                'div',
                { className: 'row', style: { gap: '6px', alignItems: 'center' } },
                h('span', { className: 'muted', style: { fontSize: '11.5px' } }, `${cRound}/${cTotal} 轮${dueTip}`),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'tr-card-del-btn',
                    'data-testid': 'memory-card-delete-btn',
                    'aria-label': `删除${subjLabel}知识点卡`,
                    title: '永久删除此 4 轮记忆卡（带墓碑防回弹）',
                    onClick: (e) => {
                      e.stopPropagation();
                      const label = String(c.q || c.leadModel || `${subjLabel}概念卡`).replace(/\$+/g, '').slice(0, 32);
                      openDeleteConfirmModal({
                        title: '删除这张 4 轮记忆卡？',
                        targetName: label,
                        message: '删除后将彻底移出 4 轮记忆复习、当天快刷与认知自测本，并写入同步墓碑（多端同步不回弹）。',
                        onConfirm: async () => {
                          await db.deleteCard(c.id, { confirmed: true });
                          flipped.delete(c.id);
                          await reloadDataFromDb();
                          toast('已删除该 4 轮记忆卡（带墓碑防回弹）', 'ok');
                          preserveScroll(() => renderStage());
                        },
                      });
                    },
                  },
                  '删除'
                )
              )
            ),
            h('div', { className: 'tr-fc-q', html: renderRichText(c.q) }),
            isOpen
              ? h('div', { className: 'tr-fc-a', html: renderRichText(c.a) })
              : h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => { flipped.add(c.id); drawGrid(); } }, '揭晓答案'),
            isOpen
              ? h(
                  'div',
                  { className: 'row', style: { justifyContent: 'flex-end', gap: '6px', flexWrap: 'wrap' } },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-outline btn-sm',
                      'data-testid': 'a-card-fail-btn',
                      onClick: async () => {
                        await commitRelativeMemoryCard(c.id, 'fail');
                        flipped.delete(c.id);
                        await reloadDataFromDb();
                        toast('卡壳已退回第 1 轮（明天 +1 天重刷）', 'info');
                        snackbar('已记录卡壳', {
                          actionLabel: '撤销',
                          onAction: async () => {
                            const u = await undoLastCheckin('card', c.id);
                            if (u.ok) { await reloadDataFromDb(); renderStage(); }
                          },
                        });
                        renderStage();
                      },
                    },
                    '✗ 卡壳 · 退回第 1 天'
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-primary btn-sm',
                      'data-testid': 'a-card-pass-btn',
                      onClick: async () => {
                        const res = await commitRelativeMemoryCard(c.id, 'pass');
                        flipped.delete(c.id);
                        await reloadDataFromDb();
                        toast(res?.graduated ? '4 轮记忆轨全通，已自动归档至已掌握' : `✓ 推进至 ${res.record.round}/${cTotal} 轮（+${res.nextIntervalDays} 天后复刷）`, 'ok');
                        snackbar('已完成概念卡 4 轮打卡', {
                          actionLabel: '撤销',
                          onAction: async () => {
                            const u = await undoLastCheckin('card', c.id);
                            if (u.ok) { await reloadDataFromDb(); renderStage(); }
                          },
                        });
                        renderStage();
                      },
                    },
                    cRound + 1 >= cTotal ? '✓ 过关并归档' : '✓ 记住了 · 下一轮'
                  )
                )
              : null
          )
        );
      }
    };

    drawGrid();
    stageHost.appendChild(h('div', { className: 'stack', style: { gap: '14px' } }, subBar, grid));
  }

  /* =====================================================================
     栏 3：裸题快辨 · 3 轮（1 / 7 / 30 天脱敏轨 + 星级分道 + 降档 + 考前加速 + 自由异法混排）
     ===================================================================== */
  function mountFreeMixExam(queue, { actionTag = 'mix_blind', headerMeta = '', onRefreshBatch = null } = {}) {
    stopTimer();
    const wrap = h('div', { className: 'tr-exam-wrap' });
    let idx = 0;
    let sessionStarted = false;
    const ratings = [];

    function renderCard() {
      stopTimer();
      clear(wrap);
      if (!queue.length) {
        wrap.appendChild(
          h(
            'div',
            { className: 'card empty-card tr-exam-card' },
            h('h2', null, '当前专题暂无可用异法混排题目'),
            h('p', null, '可切换其他专题或目标模型再试。'),
            onRefreshBatch ? h('button', { type: 'button', className: 'btn btn-outline', onClick: onRefreshBatch }, '↻ 换一批') : null
          )
        );
        return;
      }
      if (idx >= queue.length) {
        const hitN = ratings.filter((r) => r === 'hit').length;
        const missN = ratings.filter((r) => r === 'miss').length;
        wrap.appendChild(
          h(
            'div',
            { className: 'card card-pad tr-exam-card tr-done-card', 'data-testid': 'blind-session-done' },
            h('div', { className: 'tr-done-kicker' }, '本轮自由异法混排完成'),
            h('h2', null, `共完成 ${queue.length} 道裸题挑刀`),
            h('div', { className: 'tr-done-stats' }, h('span', { className: 'pill pill-pine' }, `一刀切中 ${hitN}`), h('span', { className: 'pill pill-err' }, `切错方向 ${missN}`)),
            onRefreshBatch ? h('button', { type: 'button', className: 'btn btn-primary', onClick: onRefreshBatch }, '↻ 再来一批') : null
          )
        );
        return;
      }

      const entry = queue[idx];
      const { meta, blind } = entry;
      const recLimit = getRecommendedBlindTimerSeconds(meta);
      const effectiveLimit = state.blindTimerOverride === null ? recLimit : state.blindTimerOverride;

      // 首屏处于待开始门禁态：绝不自动启动倒计时，题目待揭晓
      if (!sessionStarted) {
        const hasBoss = queue.some((x) => (Number(x?.meta?.difficulty) || 3) >= 4);
        wrap.appendChild(
          createReadyGateCard({
            kicker: headerMeta || '裸题快辨 · 自由异法混排',
            title: '题目已脱标就绪，点击开始后揭晓第 1 题并计时',
            subtitle: '隐藏书名、章节与模型标签；超时仅温和提示「已超时 +Ns」，绝不锁死交互或强行跳题。',
            countText: `本组共 ${queue.length} 道裸题`,
            recommendedSeconds: recLimit,
            recommendReason: hasBoss && recLimit >= 90 ? '综合/压轴题 ★4~★5 默认 90s' : '基础/中档题 ★1~★3 默认 60s',
            selectedLimit: effectiveLimit,
            onSelectLimit: (sec) => {
              state.blindTimerOverride = sec;
              renderCard();
            },
            onStart: (chosenSec) => {
              state.blindTimerOverride = chosenSec;
              sessionStarted = true;
              renderCard();
            },
          })
        );
        return;
      }

      const relay = createRelayMaskState(meta.relaySteps, { mode: 'browse' });
      let revealed = false;

      const timerUi = createLiveTimerBar({
        limitSeconds: effectiveLimit,
        testId: 'blind-timer',
        onLimitChange: (nextSec) => {
          state.blindTimerOverride = nextSec;
        },
      });
      timerUi.start();

      const imgs = resolveBlindImages(blind);
      const clueHost = h('div', { className: 'tr-clue-host' });
      const revealHost = h('div', { className: 'tr-reveal-host' });
      const actionBar = h('div', { className: 'tr-exam-actions' });

      /**
       * 局部重绘「线索区 / 揭晓区 / 操作条」。
       * 清空宿主会让文档高度瞬时塌陷、浏览器把 scrollTop 夹到 0，
       * 故用 preserveScroll 在绘制前后无动画精准回位，点开线索视口不跳顶。
       */
      function drawInteractive() {
        preserveScroll(drawInteractiveInner);
      }

      function drawInteractiveInner() {
        clear(clueHost);
        clear(revealHost);
        clear(actionBar);
        if (relay.revealedCount > 0 && !revealed) {
          clueHost.appendChild(
            h(
              'ol',
              { className: 'fg-relay-list tr-clue-list' },
              ...meta.relaySteps.slice(0, relay.revealedCount).map((st, i) =>
                h('li', { className: 'fg-relay-row is-open' }, h('span', { className: 'fg-relay-no' }, String(i + 1).padStart(2, '0')), h('div', { className: 'fg-relay-text', html: renderRichText(st) }))
              )
            )
          );
        }
        if (!revealed) {
          const hasMore = !relay.allRevealed && meta.relaySteps.length > 0;
          actionBar.appendChild(
            h('button', { type: 'button', className: 'btn btn-outline tr-big-btn', disabled: !hasMore, onClick: (e) => { if (e) { e.preventDefault?.(); e.stopPropagation?.(); } relay.revealNext(); drawInteractive(); } }, hasMore ? `卡壳 · 放开第 ${relay.revealedCount + 1} 行线索` : '线索已全部放开')
          );
          actionBar.appendChild(
            h('button', { type: 'button', className: 'btn btn-primary tr-big-btn', onClick: () => { revealed = true; stopTimer(); drawInteractive(); } }, '想好了 · 揭晓双链核对')
          );
          return;
        }
        const rateNext = (v) => {
          ratings.push(v);
          commitPartialDrillSession([blind.id], actionTag);
          idx += 1;
          renderCard();
        };
        revealHost.appendChild(
          h(
            'div',
            { className: 'tr-reveal-panel' },
            h(
              'div',
              { className: 'tr-reveal-meta' },
              meta.leadModel ? h('span', { className: 'fg-lead-tag' }, `主角模型：${meta.leadModel}`) : null,
              entry.role ? h('span', { className: `pill ${entry.role === 'target' ? 'pill-pine' : 'pill-apricot'}` }, entry.role === 'target' ? '本批目标模型' : '同专题异法干扰') : null
            ),
            h(
              'div',
              { className: 'fg-dual-cols' },
              h('div', { className: 'fg-chain-box is-wrong' }, h('div', { className: 'fg-chain-label' }, '✗ 我当时想错了（惯性错路）'), h('div', { className: 'fg-chain-text', html: renderRichText(meta.wrongChain || '警惕惯性套公式') })),
              h('div', { className: 'fg-chain-box is-right' }, h('div', { className: 'fg-chain-label' }, '✓ 正确触发路径（通用念头）'), h('div', { className: 'fg-chain-text', html: renderRichText(meta.rightChain || '按模型第一刀切入') }))
            ),
            h(
              'div',
              { className: 'tr-rate-bar' },
              h('span', { className: 'tr-rate-hint' }, '自评挑刀表现：'),
              h('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => rateNext('hit') }, '✓ 一刀切中'),
              h('button', { type: 'button', className: 'btn btn-danger btn-sm', onClick: () => rateNext('miss') }, '✗ 切错方向')
            )
          )
        );
      }
      drawInteractive();

      wrap.appendChild(
        h(
          'article',
          { className: 'card tr-exam-card', 'data-testid': 'blind-exam-card' },
          h(
            'div',
            { className: 'tr-exam-head' },
            h('div', { className: 'tr-exam-prog' }, h('span', { className: 'tr-exam-step' }, `第 ${idx + 1} / ${queue.length} 题`), headerMeta ? h('span', { className: 'tr-exam-kicker' }, headerMeta) : null),
            timerUi.el
          ),
          h(
            'div',
            { className: 'tr-exam-stem', 'data-testid': 'blind-stem-body' },
            h('div', { className: 'reflow-text', html: renderRichText(blind.stem || '（纯图题，请看下方原图）') }),
            imgs.length
              ? h('div', { className: 'fg-orig-gallery' }, ...imgs.map((im) => h('button', { type: 'button', className: 'fg-orig-img-btn', onClick: () => openLightbox({ title: '原题图', imgSrc: im.src }) }, h('img', { src: im.src, alt: '原题图' }))))
              : null
          ),
          clueHost,
          actionBar,
          revealHost
        )
      );
    }
    renderCard();
    return wrap;
  }

  function renderRetrievalRoundDeck(items, roundIdx) {
    stopTimer();
    const wrap = h('div', { className: 'tr-exam-wrap' });
    let idx = 0;
    let sessionStarted = false;

    function renderItem() {
      stopTimer();
      clear(wrap);
      if (!items.length) {
        const roundName = roundIdx === 0 ? '第 1 天口述' : roundIdx === 1 ? '第 7 天重做/变式' : (state.examSprint ? '第 15 天考前终极验收' : '第 30 天终极验收');
        wrap.appendChild(
          h(
            'div',
            { className: 'card empty-card tr-exam-card' },
            h('h2', null, `当前「${roundName}」队列为空`),
            h('p', null, '可在右上角「+ 录入 → B · 模型思路」新增错题，或点击右上「自由异法混排」做跨模型挑刀训练。'),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary',
                onClick: () => {
                  state.blindTab = 'mix';
                  renderStage();
                },
              },
              '开启自由异法混排 →'
            )
          )
        );
        return;
      }

      if (idx >= items.length) {
        wrap.appendChild(
          h(
            'div',
            { className: 'card card-pad tr-exam-card tr-done-card', 'data-testid': 'blind-session-done' },
            h('div', { className: 'tr-done-kicker' }, '本轮裸题快辨已完成'),
            h('h2', null, `已结算 ${items.length} 道 B 类错题`),
            h('p', { className: 'muted', style: { fontSize: '13.5px' } }, '所有相对间隔排期、星级分道与统一暴露账本均已实时更新。'),
            h('a', { href: '#/library/bank', className: 'btn btn-outline' }, '前往模型错题库查看 →')
          )
        );
        return;
      }

      const item = items[idx];
      const { meta, blind, lane, variantMeta, variantBlind } = item;
      const isBossR2 = roundIdx === 1 && lane.r2Mode === 'independent_redo';
      const isVariantR2 = roundIdx === 1 && lane.r2Mode === 'variant' && variantBlind;
      const isBossR3 = roundIdx === 2 && lane.r3Mode === 'unseen_boss_variant' && variantBlind;

      // 决定当前盲测呈现的题目载荷（绝不泄露章名与模型标签！）
      const showBlind = isVariantR2 || isBossR3 ? variantBlind : blind;
      const showMeta = isVariantR2 || isBossR3 ? variantMeta : meta;
      const recLimit = isBossR2 ? 0 : getRecommendedBlindTimerSeconds(showMeta);
      const effectiveLimit = state.blindTimerOverride === null ? recLimit : state.blindTimerOverride;

      // 首屏处于待开始门禁态：绝不自动开始倒计时
      if (!sessionStarted) {
        const roundTitle = roundIdx === 0
          ? '第 1 天裸题口述 · 待开始'
          : roundIdx === 1
            ? '第 7 天重做 / 变式验收 · 待开始'
            : `${state.examSprint ? '第 15 天' : '第 30 天'}终极脱敏验收 · 待开始`;
        wrap.appendChild(
          createReadyGateCard({
            kicker: '裸题快辨 · 3 轮脱敏轨',
            title: roundTitle,
            subtitle: '题目已抹除书名、章节与模型标签；点击开始后再揭晓第 1 题并启动计时，支持随时暂停或切不限时。',
            countText: `本组共 ${items.length} 题`,
            recommendedSeconds: recLimit,
            recommendReason: isBossR2 ? '压轴独立重做默认不限时' : (recLimit >= 90 ? '综合/压轴题 ★4~★5 默认 90s' : '基础/中档题 ★1~★3 默认 60s'),
            selectedLimit: effectiveLimit,
            onSelectLimit: (sec) => {
              state.blindTimerOverride = sec;
              renderItem();
            },
            onStart: (chosenSec) => {
              state.blindTimerOverride = chosenSec;
              sessionStarted = true;
              renderItem();
            },
          })
        );
        return;
      }

      const imgs = resolveBlindImages(showBlind);

      const relay = createRelayMaskState(showMeta.relaySteps, { mode: 'browse' });
      let revealed = false;

      const timerUi = createLiveTimerBar({
        limitSeconds: effectiveLimit,
        testId: 'blind-timer',
        onLimitChange: (nextSec) => {
          state.blindTimerOverride = nextSec;
        },
      });
      timerUi.start();

      const clueHost = h('div', { className: 'tr-clue-host' });
      const actionBar = h('div', { className: 'tr-exam-actions' });
      const revealHost = h('div', { className: 'tr-reveal-host' });

      const settle = async (verdict) => {
        const res = await commitV16RetrievalOutcome(item.id, verdict, {
          difficulty: meta.difficulty,
          examSprint: state.examSprint,
          subject: meta.subject,
          leadModel: meta.leadModel,
        });
        commitPartialDrillSession([showBlind.id], `v16_r${roundIdx + 1}`);
        await reloadDataFromDb();

        if (res?.autoCleared) {
          toast('✓ 第 3 轮终极脱敏验收过关，已自动清出至「已掌握」！', 'ok', 3600);
        } else if (res?.downgradedToRound2) {
          toast('第 3 轮卡壳：已降档退回第 2 轮，重计「今天 + 7 天」复检（绝不原地推 +30 天）', 'info', 4200);
        } else if (res?.recordCMistake) {
          toast('思路已过关（进第 3 轮），已自动记 1 次至 C 类失误统计，不打回逻辑原点', 'ok', 4200);
        } else if (res?.pushToActionDrill) {
          toast('中途过程断裂：留第 2 轮重计 +7 天，已为你标记断点推送动作特训', 'info', 4000);
        } else if (verdict === 'fail' && roundIdx === 0) {
          toast('卡壳未过：留第 1 轮，排期「今天 + 2 天」重推口述', 'info', 3400);
        } else if (verdict === 'fail' && roundIdx === 1) {
          toast('变式做错：留第 2 轮，重计「今天 + 7 天」复测', 'info', 3400);
        } else {
          toast(`✓ 过关！已推进至第 ${res.nextRound + 1} 轮（+${res.nextIntervalDays} 天后复检）`, 'ok', 3400);
        }

        snackbar('已完成本轮裸题快辨结算', {
          actionLabel: '撤销',
          onAction: async () => {
            const u = await undoLastCheckin('problem', item.id);
            if (u.ok) {
              toast('已撤销本次结算，轮次与排期已恢复', 'ok');
              await reloadDataFromDb();
              renderStage();
            }
          },
        });

        idx += 1;
        renderItem();
      };

      /**
       * 局部重绘「线索区 / 操作条 / 揭晓区」，同上做滚动位置守护。
       */
      function drawInteractive() {
        preserveScroll(drawInteractiveInner);
      }

      function drawInteractiveInner() {
        clear(clueHost);
        clear(actionBar);
        clear(revealHost);

        if (relay.revealedCount > 0 && !revealed) {
          clueHost.appendChild(
            h(
              'ol',
              { className: 'fg-relay-list tr-clue-list', 'data-testid': 'blind-clue-list' },
              ...showMeta.relaySteps.slice(0, relay.revealedCount).map((st, i) =>
                h('li', { className: 'fg-relay-row is-open' }, h('span', { className: 'fg-relay-no' }, String(i + 1).padStart(2, '0')), h('div', { className: 'fg-relay-text', html: renderRichText(st) }))
              )
            )
          );
        }

        if (!revealed) {
          const hasMore = !relay.allRevealed && showMeta.relaySteps.length > 0;
          actionBar.appendChild(
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline tr-big-btn',
                'data-testid': 'blind-clue-btn',
                disabled: !hasMore,
                onClick: (e) => {
                  if (e) {
                    e.preventDefault?.();
                    e.stopPropagation?.();
                  }
                  relay.revealNext();
                  drawInteractive();
                },
              },
              isBossR2
                ? (hasMore ? `卡壳了 · 放开第 ${relay.revealedCount + 1} 行线索` : '线索已全部放开')
                : (hasMore ? `卡壳 · 放开第 ${relay.revealedCount + 1} 行线索` : '线索已全部放开')
            )
          );
          actionBar.appendChild(
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary tr-big-btn',
                'data-testid': 'blind-reveal-btn',
                onClick: () => {
                  revealed = true;
                  stopTimer();
                  drawInteractive();
                },
              },
              isBossR2 ? '我已写完 · 核对全解' : '口述完毕 · 揭晓核对'
            )
          );
          return;
        }

        // 揭晓核对面板
        const r3Label = state.examSprint ? '+15 天（考前加速）' : '+30 天';
        let verdictBtns;
        if (roundIdx === 0) {
          verdictBtns = [
            h('button', { type: 'button', className: 'btn btn-primary btn-sm', 'data-testid': 'v16-r1-pass', onClick: () => settle('pass') }, '✓ 口述过关（进第 2 轮 · +7 天）'),
            h('button', { type: 'button', className: 'btn btn-danger btn-sm', 'data-testid': 'v16-r1-fail', onClick: () => settle('fail') }, '✗ 卡壳/未过（留第 1 轮 · +2 天重推）'),
          ];
        } else if (isBossR2) {
          // ★4~★5 第 7 天压轴独立重做：3 选项结算
          verdictBtns = [
            h('button', { type: 'button', className: 'btn btn-primary btn-sm', 'data-testid': 'v16-boss-pass', onClick: () => settle('pass_independent') }, `① 独立走通（进第 3 轮 · ${r3Label}）`),
            h('button', { type: 'button', className: 'btn btn-soft btn-sm', 'data-testid': 'v16-boss-calc-slip', onClick: () => settle('calc_slip') }, '② 思路对了，计算/细节翻车（记 C 类失误）'),
            h('button', { type: 'button', className: 'btn btn-danger btn-sm', 'data-testid': 'v16-boss-broken', onClick: () => settle('process_broken') }, '③ 中途过程断了（留第 2 轮 +7 天 · 推动作特训）'),
          ];
        } else if (roundIdx === 1) {
          // ★2~★3 中档快车道变式验收
          verdictBtns = [
            h('button', { type: 'button', className: 'btn btn-primary btn-sm', 'data-testid': 'v16-r2-pass', onClick: () => settle('pass') }, `✓ 变式过关（进第 3 轮 · ${r3Label}）`),
            h('button', { type: 'button', className: 'btn btn-danger btn-sm', 'data-testid': 'v16-r2-fail', onClick: () => settle('fail') }, '✗ 变式做错（留第 2 轮 · +7 天重计）'),
          ];
        } else {
          // 第 3 轮终极脱敏清账
          verdictBtns = [
            h('button', { type: 'button', className: 'btn btn-primary btn-sm', 'data-testid': 'v16-r3-pass', onClick: () => settle('pass') }, '✓ 终极验收过关 · 清出至「已掌握」'),
            h('button', { type: 'button', className: 'btn btn-danger btn-sm', 'data-testid': 'v16-r3-fail', onClick: () => settle('fail') }, '✗ 第 3 轮卡壳/做错（降档退回第 2 轮 · +7 天）'),
          ];
        }

        revealHost.appendChild(
          h(
            'div',
            { className: 'tr-reveal-panel', 'data-testid': 'blind-reveal-panel' },
            h(
              'div',
              { className: 'tr-reveal-meta' },
              h('span', { className: 'fg-lead-tag' }, `主角模型：${meta.leadModel}`),
              h('span', { className: `qc-meta-pill${meta.difficulty >= 4 ? ' is-amber' : ' is-green'}` }, `${lane.star} ${lane.laneLabel}`),
              ...(meta.supportModels || []).map((sm) => h('span', { className: 'mb-sup-pill' }, `接口 · ${sm}`)),
              h('a', { href: `#/library/problem/${encodeURIComponent(item.id)}`, className: 'link-btn', style: { marginLeft: 'auto', minHeight: '28px' } }, '查看原四格卡 →')
            ),
            h(
              'div',
              { className: 'fg-dual-cols' },
              h('div', { className: 'fg-chain-box is-wrong' }, h('div', { className: 'fg-chain-label' }, '✗ 我当时想错了（惯性错路）'), h('div', { className: 'fg-chain-text', html: renderRichText(meta.wrongChain || '警惕惯性错路') })),
              h('div', { className: 'fg-chain-box is-right' }, h('div', { className: 'fg-chain-label' }, '✓ 正确触发路径（通用念头）'), h('div', { className: 'fg-chain-text', html: renderRichText(meta.rightChain || '按模型核心第一刀切入') }))
            ),
            showMeta.relaySteps.length
              ? h(
                  'ol',
                  { className: 'fg-relay-list' },
                  ...showMeta.relaySteps.map((st, i) =>
                    h('li', { className: 'fg-relay-row is-open' }, h('span', { className: 'fg-relay-no' }, String(i + 1).padStart(2, '0')), h('div', { className: 'fg-relay-text', html: renderRichText(st) }))
                  )
                )
              : null,
            h('div', { className: 'tr-rate-bar tr-verdict-bar' }, ...verdictBtns)
          )
        );
      }
      drawInteractive();

      const headerTag = isBossR2
        ? '第 7 天 · 压轴独立重做任务卡（零剧透 · 四格卡与全解已锁定）'
        : isVariantR2
          ? '第 7 天 · 同模型变式验收（跳过原题重做 · 隐藏标签）'
          : isBossR3
            ? `${state.examSprint ? '第 15 天' : '第 30 天'} · 同破局思路陌生压轴变式验收`
            : roundIdx === 0
              ? '第 1 天 · 60 秒裸题口述（隐藏章名与模型标签）'
              : `${state.examSprint ? '第 15 天' : '第 30 天'} · 脱标终极清账`;

      wrap.appendChild(
        h(
          'article',
          { className: `card tr-exam-card${isBossR2 ? ' is-boss-task' : ''}`, 'data-testid': isBossR2 ? 'boss-redo-task-card' : 'blind-exam-card' },
          h(
            'div',
            { className: 'tr-exam-head' },
            h(
              'div',
              { className: 'tr-exam-prog' },
              h('span', { className: 'tr-exam-step' }, `第 ${idx + 1} / ${items.length} 题`),
              h('span', { className: `tr-exam-kicker${isBossR2 ? ' is-amber' : ''}` }, headerTag)
            ),
            timerUi.el
          ),
          h(
            'div',
            { className: 'tr-exam-stem', 'data-testid': 'blind-stem-body' },
            h('div', { className: 'reflow-text', html: renderRichText(showBlind.stem || '（本题为纯图题，请结合下方原图独立破题）') }),
            imgs.length
              ? h(
                  'div',
                  { className: 'fg-orig-gallery' },
                  ...imgs.map((im) =>
                    h(
                      'button',
                      { type: 'button', className: 'fg-orig-img-btn', onClick: () => openLightbox({ title: im.name || '原题图', imgSrc: im.src }) },
                      h('img', {
                        src: im.src,
                        alt: im.name || '原题图',
                        onError: (e) => { e.target?.closest?.('.fg-orig-img-btn')?.remove(); },
                      })
                    )
                  )
                )
              : null,
            showBlind.subQuestions.length
              ? h('div', { className: 'pc-subq' }, ...showBlind.subQuestions.map((q, i) => h('div', null, h('b', null, `(${i + 1})`), h('span', { html: renderRichText(q) }))))
              : null
          ),
          clueHost,
          actionBar,
          revealHost
        )
      );
    }

    renderItem();
    return wrap;
  }

  function renderBlind3RoundStage() {
    const queues3 = buildRetrievalRoundQueues({
      problems: allProblems,
      reviews: allReviews,
      reservePool: reserveAll,
      subject: state.blindSubject,
      examSprint: state.examSprint,
    });

    const sprintCb = h('input', {
      type: 'checkbox',
      checked: state.examSprint,
      'data-testid': 'train-exam-sprint-toggle',
      onChange: () => {
        state.examSprint = sprintCb.checked;
        settings.update({ examSprintMode: state.examSprint });
        toast(state.examSprint ? '已开启考前加速：第 3 轮 30 天压缩至 15 天' : '已恢复常规 1 / 7 / 30 天脱敏轨', 'ok');
        renderModeBar();
        renderStage();
      },
    });

    // 二级工具栏：左 物理|数学，中 第1天口述|第7天重做/变式|第30天终极验收，右 自由异法混排 + 考前加速开关
    const toolbar = h(
      'div',
      { className: 'tr-blind-toolbar card', 'data-testid': 'blind-3r-toolbar' },
      h(
        'div',
        { className: 'qc-pill-group' },
        ...['physics', 'math'].map((sk) =>
          h(
            'button',
            {
              type: 'button',
              className: `qc-pill${state.blindSubject === sk ? ' is-on' : ''}`,
              'data-testid': `blind-subj-${sk}`,
              onClick: () => {
                state.blindSubject = sk;
                state.mixExclude = [];
                ensureDefaultsForSubject(sk);
                renderStage();
              },
            },
            sk === 'physics' ? '物理' : '数学'
          )
        )
      ),
      h(
        'div',
        { className: 'qc-pill-group tr-round-pills', role: 'tablist', 'aria-label': '3 轮脱敏进度' },
        ...[
          ['r1', `第 1 天口述 (${queues3.counts.r1})`],
          ['r2', `第 7 天重做/变式 (${queues3.counts.r2})`],
          ['r3', `${state.examSprint ? '第 15 天' : '第 30 天'}终极验收 (${queues3.counts.r3})`],
        ].map(([k, lbl]) =>
          h(
            'button',
            {
              type: 'button',
              role: 'tab',
              className: `qc-pill${state.blindTab === k ? ' is-on' : ''}`,
              'aria-selected': String(state.blindTab === k),
              'data-testid': `blind-tab-${k}`,
              onClick: () => {
                state.blindTab = k;
                renderStage();
              },
            },
            lbl
          )
        )
      ),
      h(
        'div',
        { className: 'tr-blind-toolbar-right' },
        h(
          'button',
          {
            type: 'button',
            className: `btn btn-sm ${state.blindTab === 'mix' ? 'btn-primary' : 'btn-outline'}`,
            'data-testid': 'blind-sub-mix',
            onClick: () => {
              state.blindTab = state.blindTab === 'mix' ? 'r1' : 'mix';
              renderStage();
            },
          },
          '自由异法混排'
        ),
        h(
          'label',
          { className: 'switch tr-sprint-switch', title: '将第 3 轮 30 天间隔临时压缩至 15 天' },
          sprintCb,
          h('span', { className: 'switch-track', 'aria-hidden': 'true' }),
          h('span', null, '考前加速 (30天→15天)')
        )
      )
    );

    stageHost.appendChild(toolbar);

    if (state.blindTab === 'mix') {
      ensureDefaultsForSubject(state.blindSubject);
      const dict = getSubjectDictionary(state.blindSubject);
      const topicObj = dict.topics.find((t) => t.name === state.mixTopic) || dict.topics[0];
      const combinedPool = [...fgProblems, ...reserveAll];
      const batch = buildHeterogeneousMixBatch(combinedPool, {
        subject: state.blindSubject,
        topicDomain: state.mixTopic,
        targetLeadModel: state.mixModel,
        count: 8,
        excludeIds: state.mixExclude,
      });

      const topicSel = h(
        'select',
        {
          className: 'select tr-inline-sel',
          'data-testid': 'mix-topic-select',
          onChange: () => {
            state.mixTopic = topicSel.value;
            const tObj = dict.topics.find((t) => t.name === state.mixTopic);
            state.mixModel = tObj?.leadModels[0] || '';
            state.mixExclude = [];
            renderStage();
          },
        },
        ...dict.topics.map((t) => h('option', { value: t.name, selected: t.name === state.mixTopic }, `专题：${t.name}`))
      );

      const modelSel = h(
        'select',
        {
          className: 'select tr-inline-sel',
          'data-testid': 'mix-model-select',
          onChange: () => {
            state.mixModel = modelSel.value;
            state.mixExclude = [];
            renderStage();
          },
        },
        ...(topicObj?.leadModels || []).map((m) => h('option', { value: m, selected: m === state.mixModel }, `目标：${m}`))
      );

      const refreshMix = () => {
        state.mixExclude = batch.items.map((x) => x.meta.id);
        const testNext = buildHeterogeneousMixBatch(combinedPool, {
          subject: state.blindSubject,
          topicDomain: state.mixTopic,
          targetLeadModel: state.mixModel,
          count: 8,
          excludeIds: state.mixExclude,
        });
        if (testNext.items.length < 3) state.mixExclude = [];
        renderStage();
      };

      stageHost.appendChild(
        h(
          'div',
          { className: 'tr-mix-bar card card-pad' },
          h('div', { className: 'tr-mix-controls' }, topicSel, modelSel, h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: refreshMix }, '↻ 换一批')),
          h('div', { className: 'tr-mix-summary' }, h('span', { className: 'pill pill-pine' }, `本批 ${batch.stats.total} 题`), h('span', { className: 'muted', style: { fontSize: '12.5px' } }, `同专题不同主角干扰混排（目标占比 ${Math.round(batch.stats.targetRatio * 100)}%，已彻底抹除标签）`))
        )
      );
      stageHost.appendChild(mountFreeMixExam(batch.items, { actionTag: `mix_${state.mixModel || 'blind'}`, headerMeta: '自由异法混排 · 60 秒挑刀', onRefreshBatch: refreshMix }));
      return;
    }

    const activeRoundIdx = state.blindTab === 'r2' ? 1 : state.blindTab === 'r3' ? 2 : 0;
    const roundItems = activeRoundIdx === 0 ? queues3.r1 : activeRoundIdx === 1 ? queues3.r2 : queues3.r3;
    stageHost.appendChild(renderRetrievalRoundDeck(roundItems, activeRoundIdx));
  }

  /* =====================================================================
     栏 4：动作特训（4 大子栏目：审题转译 | 首步破题 | 单点连击 | 坑点狙击）
     ===================================================================== */
  function renderActionTrainingStage() {
    clearKeyHandler();
    ensureDefaultsForSubject(state.actionSubject);

    const stuckCb = h('input', {
      type: 'checkbox',
      checked: state.actionOnlyStuck,
      'data-testid': 'action-only-stuck',
      onChange: () => {
        state.actionOnlyStuck = stuckCb.checked;
        state.translateIdx = 0;
        state.firstStepIdx = 0;
        state.sniperIdx = 0;
        renderStage();
      },
    });

    const actionSubjLabel = state.actionSubject === 'math' ? '数学' : '物理';
    const topToolBar = h(
      'div',
      { className: 'tr-action-topbar card', 'data-testid': 'action-4sub-toolbar' },
      h(
        'div',
        { className: 'row', style: { gap: '8px', flexWrap: 'wrap', alignItems: 'center' } },
        h('span', { className: 'pill pill-pine', 'data-testid': 'action-subject-banner' }, `${actionSubjLabel} · 动作特训`),
        h(
          'div',
          { className: 'qc-pill-group tr-action-subtabs', role: 'tablist', 'aria-label': '动作特训 4 大子栏目', 'data-testid': 'action-subtabs-scroll' },
        ...ACTION_SUBTABS.map((st) =>
          h(
            'button',
            {
              type: 'button',
              role: 'tab',
              className: `qc-pill${state.actionSubTab === st.key ? ' is-on' : ''}`,
              'aria-selected': String(state.actionSubTab === st.key),
              'data-testid': `action-subtab-${st.key}`,
              onClick: () => {
                stopTimer();
                resetActionGates();
                state.actionSubTab = st.key;
                renderStage();
              },
            },
            st.label
          )
          )
        )
      ),
      h(
        'div',
        { className: 'tr-action-topbar-right' },
        h(
          'div',
          { className: 'qc-pill-group' },
          ...['physics', 'math'].map((sk) =>
            h(
              'button',
              {
                type: 'button',
                className: `qc-pill${state.actionSubject === sk ? ' is-on' : ''}`,
                'data-testid': `action-subj-${sk}`,
                onClick: () => {
                  stopTimer();
                  resetActionGates();
                  state.actionSubject = sk;
                  state.actionBatch = null;
                  state.translateIdx = 0;
                  state.firstStepIdx = 0;
                  state.sniperIdx = 0;
                  ensureDefaultsForSubject(sk);
                  renderStage();
                },
              },
              sk === 'physics' ? '物理' : '数学'
            )
          )
        ),
        h('label', { className: 'switch' }, stuckCb, h('span', { className: 'switch-track', 'aria-hidden': 'true' }), h('span', null, '仅看卡顿项')),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            'data-testid': 'action-shortcut-a4',
            onClick: () => {
              state.actionSubTab = 'single_drill';
              renderStage();
            },
          },
          'A4 练习纸'
        )
      )
    );

    stageHost.appendChild(topToolBar);

    /* ---------- 子栏 1：审题转译（默认 45s · 手动点击开始计时 + 暖琥珀高亮 + 浅松绿标准转译 + ←/→ 快捷键） ---------- */
    if (state.actionSubTab === 'translate') {
      const cards = buildActionSubtabCards({
        problems: allProblems,
        reservePool: reserveAll,
        subject: state.actionSubject,
        subTab: 'translate',
        onlyStuck: state.actionOnlyStuck,
      });

      if (!cards.length) {
        stageHost.appendChild(
          h('div', { className: 'card empty-card' }, h('h2', null, state.actionOnlyStuck ? '暂无标记为卡顿的审题转译项' : '暂无审题转译题卡'), h('p', null, '可取消「仅看卡顿项」开关查看全部转译卡片。'))
        );
        return;
      }

      const recLimit = getRecommendedActionTimerSeconds({ subTab: 'translate', subject: state.actionSubject });
      const effectiveLimit = state.actionTimerOverride.translate === null ? recLimit : state.actionTimerOverride.translate;

      if (!state.actionStarted.translate) {
        stageHost.appendChild(
          h(
            'div',
            { className: 'tr-exam-wrap' },
            createReadyGateCard({
              kicker: '动作特训 · 审题转译',
              title: '条件转译训练就绪，点击开始后揭晓第 1 句并计时',
              subtitle: '聚焦题干暖琥珀条件短语，快速转译出物理/数学方程；超时温和提示，绝不锁死交互。',
              countText: `本组共 ${cards.length} 句`,
              recommendedSeconds: recLimit,
              recommendReason: '条件转译 / 触发词快辨默认 45s',
              selectedLimit: effectiveLimit,
              onSelectLimit: (sec) => {
                state.actionTimerOverride.translate = sec;
                renderStage();
              },
              onStart: (chosenSec) => {
                state.actionTimerOverride.translate = chosenSec;
                state.actionStarted.translate = true;
                renderStage();
              },
            })
          )
        );
        return;
      }

      if (state.translateIdx >= cards.length) state.translateIdx = 0;
      const item = cards[state.translateIdx];
      let revealed = false;
      const startedAt = Date.now();
      const timerUi = createLiveTimerBar({
        limitSeconds: effectiveLimit,
        testId: 'translate-timer',
        onLimitChange: (nextSec) => {
          state.actionTimerOverride.translate = nextSec;
        },
      });
      timerUi.start();

      const avgSec = state.translateStats.count > 0
        ? (state.translateStats.totalMs / state.translateStats.count / 1000).toFixed(1)
        : '—';

      const markResult = (isStuck) => {
        stopTimer();
        const elapsed = Date.now() - startedAt;
        setActionStuckState(item.id, isStuck, { elapsedMs: elapsed });
        state.translateStats.count += 1;
        state.translateStats.totalMs += elapsed;
        if (isStuck) state.translateStats.stuck += 1;
        else state.translateStats.fast += 1;
        state.translateIdx = (state.translateIdx + 1) % cards.length;
        renderStage();
      };

      activeKeyHandler = (e) => {
        if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
        if (e.key === 'ArrowLeft') { e.preventDefault(); markResult(true); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); markResult(false); }
        else if (e.key === ' ' && !revealed) { e.preventDefault(); revealed = true; stopTimer(); drawReveal(); }
      };
      document.addEventListener('keydown', activeKeyHandler);

      const revealArea = h('div', { className: 'tr-trans-reveal-area' });
      const drawReveal = () => {
        clear(revealArea);
        if (!revealed) {
          revealArea.appendChild(
            h('button', { type: 'button', className: 'btn btn-primary', 'data-testid': 'translate-reveal-btn', onClick: () => { revealed = true; stopTimer(); drawReveal(); } }, '揭晓标准转译（空格）')
          );
          return;
        }
        revealArea.appendChild(
          h(
            'div',
            { className: 'tr-std-translate-box', 'data-testid': 'translate-standard-box' },
            h(
              'div',
              { className: 'row-between', style: { marginBottom: '6px' } },
              h('strong', { style: { color: 'var(--pine)' } }, '标准转译'),
              item.problemId
                ? h('a', { href: `#/library/problem/${encodeURIComponent(item.problemId)}`, className: 'link-btn', style: { minHeight: '28px' } }, '查看原错题 →')
                : h('span', { className: 'mb-lead-pill' }, item.leadModel)
            ),
            h('div', { className: 'tr-std-text', html: renderRichText(item.standard) })
          )
        );
      };
      drawReveal();

      stageHost.appendChild(
        h(
          'div',
          { className: 'tr-exam-wrap' },
          h(
            'article',
            { className: 'card tr-exam-card tr-trans-card', 'data-testid': 'action-translate-card' },
            h(
              'div',
              { className: 'tr-exam-head' },
              h('div', { className: 'tr-exam-prog' }, h('span', { className: 'tr-exam-step' }, `第 ${state.translateIdx + 1} / ${cards.length} 句`), h('span', { className: 'muted', style: { fontSize: '12px' } }, `已稳 ${state.translateStats.fast} · 卡顿 ${state.translateStats.stuck} · 均耗 ${avgSec}s`)),
              timerUi.el
            ),
            h(
              'div',
              { className: 'tr-trans-cue-box tr-trans-inline-box' },
              h('div', { className: 'tr-trans-kicker' }, '条件转译反射 · 看到句中暖琥珀高亮条件，立刻转译出物理/数学方程'),
              h('div', {
                className: 'tr-trans-stem reflow-text',
                'data-testid': 'translate-cue-text',
                html: renderHighlightedStemHtml(item.stemText || item.stemSnippet || item.cue, item.highlightClause || item.cue),
              })
            ),
            revealArea,
            h(
              'div',
              { className: 'tr-exam-actions' },
              h('button', { type: 'button', className: 'btn btn-outline tr-big-btn', 'data-testid': 'translate-stuck-btn', onClick: () => markResult(true) }, '卡顿 · 加入重练 (←)'),
              h('button', { type: 'button', className: 'btn btn-primary tr-big-btn', 'data-testid': 'translate-fast-btn', onClick: () => markResult(false) }, '秒出 · 已稳 (→)')
            )
          )
        )
      );
      return;
    }

    /* ---------- 子栏 2：首步破题（默认 90s · 手动开始计时 + 只练起手第一刀/换刀/过程切分） ---------- */
    if (state.actionSubTab === 'first_step') {
      const cards = buildActionSubtabCards({
        problems: allProblems,
        reservePool: reserveAll,
        subject: state.actionSubject,
        subTab: 'first_step',
        onlyStuck: state.actionOnlyStuck,
      });
      if (!cards.length) {
        stageHost.appendChild(h('div', { className: 'card empty-card' }, h('h2', null, '暂无首步破题训练项'), h('p', null, '可取消「仅看卡顿项」查看全部题目。')));
        return;
      }

      const recLimit = getRecommendedActionTimerSeconds({ subTab: 'first_step', subject: state.actionSubject });
      const effectiveLimit = state.actionTimerOverride.first_step === null ? recLimit : state.actionTimerOverride.first_step;

      if (!state.actionStarted.first_step) {
        stageHost.appendChild(
          h(
            'div',
            { className: 'tr-exam-wrap' },
            createReadyGateCard({
              kicker: '动作特训 · 首步破题',
              title: '只练起手第一刀、换刀与过程切分，点击开始计时',
              subtitle: '不硬算终值，专注写出可执行的第一式与过程切分；超时温和提示，不锁死交互。',
              countText: `本组共 ${cards.length} 题`,
              recommendedSeconds: recLimit,
              recommendReason: '只做第一步 / 换刀 / 过程切分默认 90s',
              selectedLimit: effectiveLimit,
              onSelectLimit: (sec) => {
                state.actionTimerOverride.first_step = sec;
                renderStage();
              },
              onStart: (chosenSec) => {
                state.actionTimerOverride.first_step = chosenSec;
                state.actionStarted.first_step = true;
                renderStage();
              },
            })
          )
        );
        return;
      }

      if (state.firstStepIdx >= cards.length) state.firstStepIdx = 0;
      const item = cards[state.firstStepIdx];
      let revealed = false;

      const timerUi = createLiveTimerBar({
        limitSeconds: effectiveLimit,
        testId: 'first-step-timer',
        onLimitChange: (nextSec) => {
          state.actionTimerOverride.first_step = nextSec;
        },
      });
      timerUi.start();

      const revealHost = h('div');
      const drawReveal = () => {
        clear(revealHost);
        if (!revealed) {
          revealHost.appendChild(
            h('button', { type: 'button', className: 'btn btn-primary', onClick: () => { revealed = true; stopTimer(); drawReveal(); } }, '核对标准第一刀')
          );
          return;
        }
        revealHost.appendChild(
          h(
            'div',
            { className: 'tr-std-translate-box' },
            h('div', { className: 'row-between', style: { marginBottom: '6px' } }, h('strong', { style: { color: 'var(--pine)' } }, `标准起手第一刀 · ${item.leadModel}`), item.problemId ? h('a', { href: `#/library/problem/${encodeURIComponent(item.problemId)}`, className: 'link-btn', style: { minHeight: '28px' } }, '查看原错题 →') : null),
            h('div', { className: 'tr-std-text', html: renderRichText(item.firstMove) })
          )
        );
      };
      drawReveal();

      stageHost.appendChild(
        h(
          'div',
          { className: 'tr-exam-wrap' },
          h(
            'article',
            { className: 'card tr-exam-card', 'data-testid': 'action-first-step-card' },
            h(
              'div',
              { className: 'tr-exam-head' },
              h('div', { className: 'tr-exam-prog' }, h('span', { className: 'tr-exam-step' }, `首步破题 · 第 ${state.firstStepIdx + 1} / ${cards.length} 题`), h('span', { className: 'tr-exam-kicker' }, '只练起手第一刀，不硬算终值')),
              timerUi.el
            ),
            h('div', { className: 'tr-exam-stem', html: renderRichText(item.stem) }),
            h('div', { className: 'tr-firststep-checklist' }, ...item.checklist.map((step) => h('span', { className: 'qc-meta-pill is-amber' }, step))),
            revealHost,
            h(
              'div',
              { className: 'tr-exam-actions' },
              h('button', { type: 'button', className: 'btn btn-outline tr-big-btn', onClick: () => { stopTimer(); setActionStuckState(item.id, true); state.firstStepIdx = (state.firstStepIdx + 1) % cards.length; renderStage(); } }, '卡顿 · 加入重练'),
              h('button', { type: 'button', className: 'btn btn-primary tr-big-btn', onClick: () => { stopTimer(); setActionStuckState(item.id, false); state.firstStepIdx = (state.firstStepIdx + 1) % cards.length; renderStage(); } }, '首步已稳 · 下一题')
            )
          )
        )
      );
      return;
    }

    /* ---------- 子栏 4：坑点狙击（默认 45s · 手动开始计时 + 高频陷阱与惯性错路） ---------- */
    if (state.actionSubTab === 'pitfall_sniper') {
      const cards = buildActionSubtabCards({
        problems: allProblems,
        reservePool: reserveAll,
        subject: state.actionSubject,
        subTab: 'pitfall_sniper',
        onlyStuck: state.actionOnlyStuck,
      });
      if (!cards.length) {
        stageHost.appendChild(h('div', { className: 'card empty-card' }, h('h2', null, '暂无坑点狙击训练项'), h('p', null, '可取消「仅看卡顿项」查看全部陷阱题卡。')));
        return;
      }

      const recLimit = getRecommendedActionTimerSeconds({ subTab: 'pitfall_sniper', subject: state.actionSubject });
      const effectiveLimit = state.actionTimerOverride.pitfall_sniper === null ? recLimit : state.actionTimerOverride.pitfall_sniper;

      if (!state.actionStarted.pitfall_sniper) {
        stageHost.appendChild(
          h(
            'div',
            { className: 'tr-exam-wrap' },
            createReadyGateCard({
              kicker: '动作特训 · 坑点狙击',
              title: '高频陷阱狙击就绪，点击开始后揭晓第 1 题并计时',
              subtitle: '一眼识别题干伪装与惯性错路，先口述避坑第一刀再核对；超时不锁死交互。',
              countText: `本组共 ${cards.length} 题`,
              recommendedSeconds: recLimit,
              recommendReason: '找坑狙击默认 45s',
              selectedLimit: effectiveLimit,
              onSelectLimit: (sec) => {
                state.actionTimerOverride.pitfall_sniper = sec;
                renderStage();
              },
              onStart: (chosenSec) => {
                state.actionTimerOverride.pitfall_sniper = chosenSec;
                state.actionStarted.pitfall_sniper = true;
                renderStage();
              },
            })
          )
        );
        return;
      }

      if (state.sniperIdx >= cards.length) state.sniperIdx = 0;
      const item = cards[state.sniperIdx];
      let revealed = false;

      const timerUi = createLiveTimerBar({
        limitSeconds: effectiveLimit,
        testId: 'sniper-timer',
        onLimitChange: (nextSec) => {
          state.actionTimerOverride.pitfall_sniper = nextSec;
        },
      });
      timerUi.start();

      const revealHost = h('div');
      const drawReveal = () => {
        clear(revealHost);
        if (!revealed) {
          revealHost.appendChild(h('button', { type: 'button', className: 'btn btn-primary', onClick: () => { revealed = true; stopTimer(); drawReveal(); } }, '揭晓高频陷阱与避坑第一刀'));
          return;
        }
        revealHost.appendChild(
          h(
            'div',
            { className: 'fg-dual-cols' },
            h('div', { className: 'fg-chain-box is-wrong' }, h('div', { className: 'fg-chain-label' }, '✗ 惯性错路（最易踩的坑）'), h('div', { className: 'fg-chain-text', html: renderRichText(item.trap) })),
            h('div', { className: 'fg-chain-box is-right' }, h('div', { className: 'fg-chain-label' }, '✓ 避坑第一刀（正确触发）'), h('div', { className: 'fg-chain-text', html: renderRichText(item.counter) }))
          )
        );
      };
      drawReveal();

      stageHost.appendChild(
        h(
          'div',
          { className: 'tr-exam-wrap' },
          h(
            'article',
            { className: 'card tr-exam-card', 'data-testid': 'action-pitfall-sniper-card' },
            h(
              'div',
              { className: 'tr-exam-head' },
              h('div', { className: 'tr-exam-prog' }, h('span', { className: 'tr-exam-step' }, `坑点狙击 · 第 ${state.sniperIdx + 1} / ${cards.length} 题`), h('span', { className: 'mb-lead-pill' }, item.leadModel)),
              timerUi.el
            ),
            h('div', { className: 'tr-trans-cue-box' }, h('div', { className: 'tr-trans-kicker' }, '预判：看到这道题的伪装条件，最容易掉进什么惯性陷阱？'), h('div', { className: 'tr-exam-stem', style: { minHeight: 'auto' }, html: renderRichText(item.stem) })),
            revealHost,
            h(
              'div',
              { className: 'tr-exam-actions' },
              h('button', { type: 'button', className: 'btn btn-outline tr-big-btn', onClick: () => { stopTimer(); setActionStuckState(item.id, true); state.sniperIdx = (state.sniperIdx + 1) % cards.length; renderStage(); } }, '差点踩坑 · 加入重练'),
              h('button', { type: 'button', className: 'btn btn-primary tr-big-btn', onClick: () => { stopTimer(); setActionStuckState(item.id, false); state.sniperIdx = (state.sniperIdx + 1) % cards.length; renderStage(); } }, '已识破 · 下一题')
            )
          )
        )
      );
      return;
    }

    /* ---------- 子栏 3：单点连击（高密度连打 + 自由勾选 + 换一批锁定已选 + A4 2×3 练习画图纸） ---------- */
    const dict = getSubjectDictionary(state.actionSubject);
    const combinedPool = [...reserveAll, ...fgProblems];
    const scopeKey = `${state.actionSubject}|${state.actionName}|${state.actionMaxDiff}`;

    if (!state.actionBatch || state.actionScopeKey !== scopeKey) {
      state.actionScopeKey = scopeKey;
      state.actionExclude = [];
      state.actionBatch = selectActionDrillBatch(combinedPool, {
        subject: state.actionSubject,
        actionName: state.actionName,
        maxDifficulty: state.actionMaxDiff,
        count: 6,
      });
      state.actionSelected = new Set(state.actionBatch.items.map((x) => x.meta.id));
    }

    const batch = state.actionBatch;
    const selectedItems = filterSelectedActionItems(batch.items, state.actionSelected);
    const selCount = selectedItems.length;

    const resolveImgForPrint = (meta) =>
      meta.images[0]?.src || (meta.sourceKind === 'foreground' ? imgByProb.get(meta.id)?.[0]?.src : '') || '';

    const refreshAction = () => {
      const lockedIds = batch.items.map((x) => x.meta.id).filter((id) => state.actionSelected.has(id));
      const unlockedIds = batch.items.map((x) => x.meta.id).filter((id) => !state.actionSelected.has(id));
      if (lockedIds.length >= 6) {
        toast('当前 6 道题均已勾选锁定，请先取消不想保留的题目再换一批', 'info');
        return;
      }
      state.actionExclude = [...new Set([...state.actionExclude, ...unlockedIds])];
      let nextBatch = selectActionDrillBatch(combinedPool, {
        subject: state.actionSubject,
        actionName: state.actionName,
        maxDifficulty: state.actionMaxDiff,
        count: 6,
        lockedIds,
        excludeIds: state.actionExclude,
      });
      if (nextBatch.items.length <= lockedIds.length) {
        state.actionExclude = [];
        nextBatch = selectActionDrillBatch(combinedPool, {
          subject: state.actionSubject,
          actionName: state.actionName,
          maxDifficulty: state.actionMaxDiff,
          count: 6,
          lockedIds,
        });
      }
      state.actionBatch = nextBatch;
      state.actionSelected = new Set(nextBatch.items.map((x) => x.meta.id));
      renderStage();
      toast(lockedIds.length ? `已锁定保留 ${lockedIds.length} 道已选题，替换了其余题目` : '已换一批单点连击题', 'info');
    };

    const buildSelectedPrintHtml = () => {
      const picked = filterSelectedActionItems(batch.items, state.actionSelected);
      if (!picked.length) {
        toast('请先勾选要打印的题目', 'err');
        return null;
      }
      commitPartialDrillSession(picked.map((x) => x.meta.id), state.actionName);
      return {
        picked,
        html: buildActionSheet2x3PrintHtml(picked, {
          actionName: state.actionName,
          resolveImageSrc: resolveImgForPrint,
        }),
      };
    };

    const print2x3 = () => {
      const res = buildSelectedPrintHtml();
      if (!res) return;
      triggerSystemPrint(res.html);
      toast(`已排版已选 ${res.picked.length} 题「${state.actionName}」A4 2×3 画图纸`, 'ok');
    };

    const openPrintPreviewWindow = () => {
      const res = buildSelectedPrintHtml();
      if (!res) return;
      const out = openStandalonePrintWindow(res.html, {
        title: `专题动作特训 · ${state.actionName}（${res.picked.length} 题 · A4 2×3）`,
        filename: `动作特训-${state.actionName}-${res.picked.length}题.html`,
      });
      toast(out.mode === 'window' ? `已在新窗口打开 A4 2×3 独立打印页（共 ${res.picked.length} 题）` : `已自动下载独立打印 HTML 文件（共 ${res.picked.length} 题）`, 'ok');
    };

    const diffSel = h(
      'select',
      {
        className: 'select tr-inline-sel',
        onChange: () => {
          state.actionMaxDiff = Number(diffSel.value) || 5;
          state.actionBatch = null;
          renderStage();
        },
      },
      h('option', { value: '5', selected: state.actionMaxDiff === 5 }, '全部难度'),
      h('option', { value: '3', selected: state.actionMaxDiff === 3 }, '难度 ≤ ★3（纯练动作）'),
      h('option', { value: '4', selected: state.actionMaxDiff === 4 }, '难度 ≤ ★4')
    );

    stageHost.appendChild(
      h(
        'div',
        { className: 'card card-pad stack tr-action-ctrl' },
        h(
          'div',
          { className: 'row-between', style: { flexWrap: 'wrap', gap: '10px' } },
          diffSel,
          h(
            'div',
            { className: 'row', style: { gap: '6px', flexWrap: 'wrap' } },
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', 'data-testid': 'action-select-all', disabled: !batch.items.length, onClick: () => { state.actionSelected = new Set(batch.items.map((x) => x.meta.id)); renderStage(); } }, '全选'),
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', 'data-testid': 'action-clear-all', disabled: selCount === 0, onClick: () => { state.actionSelected = new Set(); renderStage(); } }, '清空'),
            h('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'action-refresh-btn', onClick: refreshAction }, '↻ 换一批（锁定已选）'),
            h('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'action-print-popout', disabled: selCount === 0, onClick: openPrintPreviewWindow }, '新窗口打开独立打印页'),
            h('button', { type: 'button', className: 'btn btn-primary btn-sm', 'data-testid': 'action-print-2x3', disabled: selCount === 0, onClick: print2x3 }, selCount > 0 ? `打印已选 ${selCount} 题 · A4 2×3` : '请先勾选题目')
          )
        ),
        h(
          'div',
          { className: 'qc-chip-grid' },
          ...(dict.supportModels || []).map((sm) =>
            h(
              'button',
              {
                type: 'button',
                className: `qc-chip${state.actionName === sm ? ' is-on' : ''}`,
                'data-action-chip': sm,
                onClick: () => {
                  state.actionName = sm;
                  state.actionBatch = null;
                  renderStage();
                },
              },
              sm
            )
          )
        ),
        h(
          'div',
          { className: 'tr-action-banner' },
          h('strong', null, `单点连击 · 当前专攻动作：【${state.actionName}】`),
          h('span', { className: 'muted' }, `已选 ${selCount} / ${batch.items.length} 题（点卡片右上角复选框可自由取舍，换一批自动锁定已选）`)
        )
      )
    );

    if (!batch.items.length) {
      stageHost.appendChild(h('div', { className: 'card empty-card', style: { marginTop: '14px' } }, h('h2', null, `暂未检索到【${state.actionName}】动作题`), h('p', null, '可切换其他单点动作或放宽难度筛选。')));
      return;
    }

    const drillRecLimit = getRecommendedActionTimerSeconds({
      subTab: 'single_drill',
      subject: state.actionSubject,
      actionName: state.actionName,
    });
    const drillEffectiveLimit = state.actionTimerOverride.single_drill === null ? drillRecLimit : state.actionTimerOverride.single_drill;

    if (!state.actionStarted.single_drill && !state.singleDrillPrintOnly) {
      stageHost.appendChild(
        h(
          'div',
          { className: 'tr-exam-wrap', style: { marginTop: '14px' } },
          createReadyGateCard({
            kicker: `动作特训 · 单点连击【${state.actionName}】`,
            title: '单点连击题组已就绪，点击开始后展开题目并启动计时',
            subtitle: '如需直接勾选排版 A4 2×3 练习纸，也可点击右侧按钮进入浏览打印态（不走表）。',
            countText: `本组共 ${batch.items.length} 题`,
            recommendedSeconds: drillRecLimit,
            recommendReason: state.actionSubject === 'math' ? '数学纯变形/单点专项默认 120s' : '只做第一步 / 过程切分 / 单点连击默认 90s',
            selectedLimit: drillEffectiveLimit,
            onSelectLimit: (sec) => {
              state.actionTimerOverride.single_drill = sec;
              renderStage();
            },
            onStart: (chosenSec) => {
              state.actionTimerOverride.single_drill = chosenSec;
              state.actionStarted.single_drill = true;
              state.singleDrillPrintOnly = false;
              renderStage();
            },
            secondaryBtn: h(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline',
                'data-testid': 'single-drill-browse-print-btn',
                onClick: () => {
                  state.singleDrillPrintOnly = true;
                  state.actionStarted.single_drill = false;
                  renderStage();
                },
              },
              '直接浏览并打印 A4 练习纸'
            ),
          })
        )
      );
      return;
    }

    if (state.actionStarted.single_drill) {
      const drillTimerUi = createLiveTimerBar({
        limitSeconds: drillEffectiveLimit,
        testId: 'single-drill-timer',
        onLimitChange: (nextSec) => {
          state.actionTimerOverride.single_drill = nextSec;
        },
      });
      drillTimerUi.start();
      stageHost.appendChild(
        h(
          'div',
          { className: 'card tr-drill-timer-bar', 'data-testid': 'single-drill-timer-bar' },
          h('strong', null, `正在计时连击：【${state.actionName}】（共 ${batch.items.length} 题）`),
          drillTimerUi.el
        )
      );
    }

    stageHost.appendChild(
      h(
        'div',
        { className: 'tr-action-grid', 'data-testid': 'action-drill-grid' },
        ...batch.items.map(({ meta, locked }, i) => {
          const firstImg = resolveImgForPrint(meta);
          const isChecked = state.actionSelected.has(meta.id);
          const cb = h('input', {
            type: 'checkbox',
            className: 'tr-ac-checkbox',
            checked: isChecked,
            'aria-label': `勾选第 ${i + 1} 题用于打印`,
            'data-testid': 'action-card-cb',
            onChange: () => {
              if (cb.checked) state.actionSelected.add(meta.id);
              else state.actionSelected.delete(meta.id);
              renderStage();
            },
          });
          return h(
            'article',
            { className: `card tr-action-card${isChecked ? ' is-checked' : ' is-unchecked'}`, dataset: { id: meta.id } },
            h(
              'div',
              { className: 'tr-ac-head' },
              h('span', { className: 'fg-num' }, String(i + 1).padStart(2, '0')),
              h('span', { className: 'tr-ac-src' }, meta.sourceLabel || '专项题库'),
              locked ? h('span', { className: 'sim-lock-badge' }, '已锁定') : null,
              h('span', { className: `mb-star-badge${meta.difficulty >= 4 ? ' is-amber' : ''}` }, `★${meta.difficulty}`),
              h('label', { className: 'tr-ac-pick' }, cb, h('span', null, isChecked ? '已选' : '选择'))
            ),
            h('div', { className: 'tr-ac-stem', html: renderRichText(safeTruncateRichText(meta.stem, 180)) }),
            firstImg
              ? h('button', { type: 'button', className: 'tr-ac-fig', onClick: () => openLightbox({ title: meta.sourceLabel || '题图', imgSrc: firstImg }) }, h('img', { src: firstImg, alt: '题图' }))
              : null
          );
        })
      )
    );

    stageHost.appendChild(
      h(
        'div',
        { className: 'tr-sticky-print-bar no-print', 'data-testid': 'action-sticky-print-bar' },
        h(
          'div',
          { className: 'tr-sticky-print-left' },
          h('strong', null, `已选 ${selCount} / ${batch.items.length} 题`),
          h('span', { className: 'muted', style: { fontSize: '12.5px' } }, `动作：【${state.actionName}】· A4 2×3 练习画图纸`)
        ),
        h(
          'div',
          { className: 'tr-sticky-print-actions' },
          h('button', { type: 'button', className: 'btn btn-ghost btn-sm', disabled: !batch.items.length, onClick: () => { state.actionSelected = new Set(batch.items.map((x) => x.meta.id)); renderStage(); } }, '全选'),
          h('button', { type: 'button', className: 'btn btn-ghost btn-sm', disabled: selCount === 0, onClick: () => { state.actionSelected = new Set(); renderStage(); } }, '清空'),
          h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: refreshAction }, '↻ 换一批（锁定已选）'),
          h('button', { type: 'button', className: 'btn btn-outline btn-sm', disabled: selCount === 0, onClick: openPrintPreviewWindow }, '新窗口打开独立打印页'),
          h('button', { type: 'button', className: 'btn btn-primary btn-sm', disabled: selCount === 0, onClick: print2x3 }, selCount > 0 ? `打印已选 ${selCount} 题 · A4 2×3` : '请先勾选题目')
        )
      )
    );
  }

  function renderStage() {
    stopTimer();
    clearKeyHandler();
    clear(stageHost);

    if (state.mode === 'today_flash') {
      renderTodayFlashStage();
    } else if (state.mode === 'memory_4r') {
      renderMemory4RStage();
    } else if (state.mode === 'blind') {
      renderBlind3RoundStage();
    } else {
      renderActionTrainingStage();
    }
  }

  const page = h(
    'div',
    { className: 'container tr-page' },
    h(
      'header',
      { className: 'tr-header' },
      h('h1', null, '今日训练台'),
      h('p', { className: 'muted' }, '双轨科学复习：当天快刷 + 4 轮记忆复习（1/3/7/15） + 裸题快辨 3 轮（1/7/30） + 动作特训。')
    ),
    modeBar,
    warnBar,
    stageHost
  );

  let liveTimer = null;
  const scheduleLiveSync = () => {
    if (disposed) return;
    if (liveTimer) clearTimeout(liveTimer);
    liveTimer = setTimeout(async () => {
      liveTimer = null;
      await reloadDataFromDb();
      if (!activeTimer && (state.mode === 'today_flash' || state.mode === 'memory_4r')) {
        renderStage();
      }
    }, 80);
  };
  const liveOffs = [
    bus.on('db:problems-changed', scheduleLiveSync),
    bus.on('db:cards-changed', scheduleLiveSync),
    bus.on('db:reviews-changed', scheduleLiveSync),
    bus.on('db:classical-changed', scheduleLiveSync),
    bus.on('chineseStudy:changed', scheduleLiveSync),
    bus.on('ledger:changed', scheduleLiveSync),
    bus.on('review:changed', scheduleLiveSync),
    bus.on('sync:merged', scheduleLiveSync),
  ];

  rootEl.appendChild(page);
  renderModeBar();
  renderGlobalWarnings();
  renderStage();

  return () => {
    disposed = true;
    if (liveTimer) clearTimeout(liveTimer);
    liveOffs.forEach((off) => off());
    stopTimer();
    clearKeyHandler();
    blobUrls.forEach((u) => URL.revokeObjectURL(u));
  };
}
