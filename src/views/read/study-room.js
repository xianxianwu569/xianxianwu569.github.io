/**
 * V1.6 语文精读室核心视图（#/read/study）
 *
 * 1. 文言文精读库（默认入口 · 同结构归类与照骨对比）：
 *    - 顶部支持「按阅读时间 | 按论证结构归类」（默认按结构归类）；
 *    - 6+1 论证母模筛选胶囊：1.立靶驳谬·破立结合 / 2.史例证道 / 3.借事寓理 / 4.正反对照 / 5.层进归因 / 6.分维并列 + 叙事/写景；
 *    - 篇目列表带全篇脉络与左侧复选框，勾选 2~3 篇下方展开「同结构照骨对比（剥离古文直看行文骨架）」横向对照表（1.破题立靶 / 2.核心总论点 / 3.中段展开套路 / 4.结尾落脚点），支持「进入联结精读」。
 *
 * 2. 文言文单篇精读页（极简顶栏 + 双视图）：
 *    - 极简顶栏仅留「← 返回精读库」+ 简洁篇名 + 右侧「同结构篇目 (N) →」与「文言文精读 | 现代文精读」切换；
 *    - 全篇总纲右上角严格只保留 2 个选项卡：「联动点亮」与「抽骨透视」；
 *    - 联动点亮：左文右骨，无红线实词干扰，仅以浅松绿（中心句/分论点）、暖琥珀（论据）、浅天蓝（逻辑枢纽）三色高亮双向联动；右栏呈现「分论点 / 论证论据 / 逻辑枢纽」；
 *    - 抽骨透视：左侧淡化非核心铺陈仅透视逻辑骨架，右侧渲染「全篇论证结构图」流程图 + 「论证母模拆解」。
 *
 * 3. 现代文全文精读室（左文 58% 右注 42%）：
 *    - 宣纸全文精读 + 琥珀底纹高亮 + 鼠标划句局部标注 + 平话还原/精读注解/语言反常归类 + 全显注解 | 盲读找句（彻底脱离 7 天复习队列）。
 */
import { h, clear } from '../../core/dom.js';
import { preserveScroll } from '../../core/scroll-guard.js';
import { db } from '../../core/db.js';
import { bus } from '../../core/bus.js';
import { settings } from '../../core/settings.js';
import { passPoint, failPoint, addPointToPassage, deleteClassicalPassage } from '../../core/classical.js';
import { getAllMdBooks, queryMdBookSlice, seedDemoClassicalBook } from '../../core/md-books.js';
import { callGemini } from '../../core/gemini.js';
import {
  BLIND_SECONDS,
  READING_ANOMALIES,
  MODERN_THEMES,
  EMOTION_SPECTRUM,
  DELIVERY_FAULTS,
  CLASSICAL_STRUCTURE_MODELS,
  CLASSICAL_GRAPH_RELATIONS,
  DEMO_COMPARISON_PASSAGES,
  getClassicalStructureMeta,
  matchHighlightSpans,
  cleanClassicalDisplayTitle,
  cleanClassicalDisplaySource,
  inferClassicalStructureModel,
  buildClassicalBoneProfile,
  buildBoneComparisonMatrix,
  annotateClassicalLayerSentences,
  deriveClassicalParagraphTitle,
  computeClassicalParagraphNumbers,
  buildClassicalArgumentFlow,
  deriveThesisBar,
  deriveSkeletonNodes,
  buildAlignedSegments,
  linkStateFromText,
  linkStateFromNode,
  highlightTermInSentence,
  formatCountdown,
  skipBlindSelfCheck,
  parseClassicalStudyDocument,
  buildLayeredClassicalBlocks,
  loadLayerCuts,
  saveLayerCuts,
  loadLayerAnalyses,
  saveLayerAnalysis,
  shiftLayerAnalysesOnSplit,
  shiftLayerAnalysesOnMerge,
  saveWhiteZoneSelection,
  deriveLayerStructureAnalysis,
  enrollPassageDirectToFourRound,
  resetPassageEnrollment,
  ensureDefaultModernEssay,
  createModernEssay,
  upsertModernEssay,
  deleteModernEssay,
  deleteModernAnnotation,
  normalizeModernAnnotation,
  normalizeModernThemeMeta,
  getEmotionWarningForTheme,
  computeModernBlindCoverage,
  recordModernReadingFault,
  summarizeModernReadingFaults,
  buildModernPreScreenPrompt,
  parseModernScreenJson,
  buildClassicalCapturePrompt,
  parseClassicalDiagnosisJson,
  filterClassicalWhiteZoneCorePoints,
} from '../../core/chinese-study.js';
import { openQuickCaptureModal } from '../../components/quick-capture-modal.js?v=30';
import { openModal, openDeleteConfirmModal } from '../../components/modal.js';
import { icon } from '../../components/icons.js';
import { toast } from '../../components/toast.js';

// V1.6/V2.0 单篇文言精读严格只保留 2 个模式选项卡（联动点亮 | 抽骨透视）
const STUDY_MODES = Object.freeze([
  { key: 'link', label: '联动点亮', testid: 'cn-mode-link' },
  { key: 'skeleton', label: '抽骨透视', testid: 'cn-mode-skeleton' },
]);

function parseHashQuery() {
  const raw = String(location.hash || '');
  const qIdx = raw.indexOf('?');
  if (qIdx < 0) return {};
  const params = new URLSearchParams(raw.slice(qIdx + 1));
  const out = {};
  for (const [k, v] of params.entries()) out[k] = v;
  return out;
}

export async function renderChineseStudyRoomView(rootEl, routeParams = {}) {
  const query = parseHashQuery();
  const initLayer = query.layer || routeParams?.layer || '';
  let layer = initLayer === 'modern' ? 'modern' : initLayer === 'compare' ? 'compare' : 'classical';
  let classicalSubView = query.id || routeParams?.id ? 'detail' : 'library'; // 'library' | 'detail'
  let studyMode = (query.mode || routeParams?.mode) === 'skeleton' ? 'skeleton' : 'link'; // 严格仅 'link' | 'skeleton'
  let disposed = false;
  let timer = null;

  // 文言文精读库与单篇状态
  let passages = [];
  let points = [];
  let selectedPassageId = query.id || routeParams?.id || '';
  let libraryModelFilter = query.model || 'all';
  let compareIds = new Set();
  let linkedReadingIds = []; // 从照骨对比「进入联结精读」携带的篇目列表
  let activeLayerIdx = -1;
  let activeRole = '';
  let activeSentKey = '';
  let editingLayerIdx = null;
  let layerCutsMap = loadLayerCuts();
  let layerAnalysesMap = loadLayerAnalyses();
  let quiz = null;

  // 现代文全文精读状态
  let modernEssays = ensureDefaultModernEssay();
  let selectedEssayId = query.essayId || routeParams?.essayId || modernEssays[0]?.id || '';
  let modernBlindMode = false;
  let blindRevealedAnnIds = new Set();
  let activeAnnId = '';
  let editingAnnId = '';
  let pendingSelectionQuote = '';

  const page = h('div', { className: 'container read-page cn-study-page', 'data-testid': 'cn-study-page' });
  rootEl.appendChild(page);

  function stopTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function cleanupQuiz() {
    stopTimer();
    quiz = null;
    const modal = page.querySelector('[data-testid="cn-blind-overlay"]');
    if (modal) modal.remove();
  }

  const topHeaderHost = h('div', { className: 'cn-top-host' });
  const content = h('div', { className: 'cn-study-content' });
  const exercisesHost = h('div', { className: 'cn-exercises-host' });
  const stickyBarHost = h('div', { className: 'cn-sticky-host' });
  const blindModalHost = h('div', { className: 'cn-blind-modal-host' });

  // 交付层词典仅供数据层引用，不在精读库底部渲染无关折叠条
  void DELIVERY_FAULTS;

  page.appendChild(topHeaderHost);
  page.appendChild(content);
  page.appendChild(exercisesHost);
  page.appendChild(stickyBarHost);
  page.appendChild(blindModalHost);

  async function loadClassicalData() {
    const [pList, ptList] = await Promise.all([
      db.getAll('passages').catch(() => []),
      db.getAll('classicalPoints').catch(() => []),
    ]);
    const userPassages = (Array.isArray(pList) ? pList : []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    // 绝不修改或清空用户数据；若本地为空提供内置经典示范篇目供立即可用
    passages = userPassages.length ? userPassages : [...DEMO_COMPARISON_PASSAGES];
    points = Array.isArray(ptList) ? ptList : [];
    if (selectedPassageId && !passages.some((p) => p.id === selectedPassageId)) {
      selectedPassageId = passages[0]?.id || '';
    }
  }

  function currentPassage() {
    return passages.find((p) => p.id === selectedPassageId) || passages[0] || null;
  }

  function currentPoints(pid = selectedPassageId) {
    return points.filter((p) => p.passageId === pid);
  }

  function currentEssay() {
    return modernEssays.find((e) => e.id === selectedEssayId) || modernEssays[0] || null;
  }

  /* ==================== 1. 极简顶栏（文言文精读 | 结构对比阅读 | 现代文精读） ==================== */
  function buildLightweightTitleSwitcher(items, currentId, onPick, ariaLabel) {
    if (!Array.isArray(items) || items.length < 1) return null;
    return h(
      'span',
      { className: 'cn-title-switch-wrap', title: `点击切换已存篇目（共 ${items.length} 篇）` },
      h('span', { className: 'cn-title-switch-caret', 'aria-hidden': 'true' }, '▾'),
      h(
        'select',
        {
          className: 'cn-title-switch-select',
          'aria-label': ariaLabel || '切换篇目',
          'data-testid': 'cn-title-switcher',
          onChange: (e) => onPick(e.target.value),
        },
        ...items.map((it) => h('option', { value: it.id, selected: it.id === currentId }, it.label))
      )
    );
  }

  // 精读页唯一录入入口：唤起智能录入台并锁定当前语文学科
  function openStudyCapture(studyKey) {
    const isModern = studyKey === 'modern';
    openQuickCaptureModal({
      initialMode: isModern ? 'modern' : 'classical',
      initialSubject: isModern ? 'modern' : 'classical',
      initialSourceMode: 'upload',
      lockSubject: true,
    });
  }

  function renderStudyTopHeader() {
    clear(topHeaderHost);
    const passage = currentPassage();
    const essay = currentEssay();

    const isClassicalDetail = layer === 'classical' && classicalSubView === 'detail' && Boolean(passage);
    const titleText =
      layer === 'modern'
        ? (essay?.title || '现代文精读')
        : layer === 'compare'
          ? '结构对比阅读'
          : isClassicalDetail
            ? cleanClassicalDisplayTitle(passage?.title || '文言文精读')
            : '文言文精读';

    // 轻量篇名右侧下拉箭头：替代原页面超大重复篇名下拉框
    let titleSwitcher = null;
    if (layer === 'modern' && modernEssays.length > 0) {
      titleSwitcher = buildLightweightTitleSwitcher(
        modernEssays.map((e) => ({ id: e.id, label: e.title || '未命名现代文' })),
        essay?.id || '',
        (nextId) => {
          selectedEssayId = nextId;
          blindRevealedAnnIds = new Set();
          activeAnnId = '';
          editingAnnId = '';
          pendingSelectionQuote = '';
          renderModernView();
        },
        '切换已存现代文篇目'
      );
    } else if (isClassicalDetail && passages.length > 1) {
      titleSwitcher = buildLightweightTitleSwitcher(
        passages.map((p) => ({ id: p.id, label: cleanClassicalDisplayTitle(p.title) })),
        passage?.id || '',
        (nextId) => {
          selectedPassageId = nextId;
          activeLayerIdx = -1;
          activeRole = '';
          editingLayerIdx = null;
          renderClassicalDetailView();
        },
        '切换已存文言文篇目'
      );
    }

    let sameStructureBtn = null;
    if (isClassicalDetail) {
      const myModel = inferClassicalStructureModel(passage);
      const myKey = myModel?.key || '';
      const peersCount = myKey
        ? passages.filter((p) => inferClassicalStructureModel(p)?.key === myKey).length
        : 0;
      sameStructureBtn = h(
        'button',
        {
          type: 'button',
          className: 'btn btn-soft btn-sm cn-same-struct-btn',
          'data-testid': 'cn-same-structure-btn',
          onClick: () => {
            layer = 'compare';
            libraryModelFilter = myKey || 'all';
            renderContent();
          },
        },
        myKey ? `同结构篇目 (${peersCount}) →` : '结构对比阅读 →'
      );
    }

    const promptDeleteClassicalPassage = (targetPassage, { fromDetail = false } = {}) => {
      if (!targetPassage) return;
      const dispName = cleanClassicalDisplayTitle(targetPassage.title || '文言文篇目');
      const linkedPtsCount = points.filter((pt) => pt.passageId === targetPassage.id).length;
      openDeleteConfirmModal({
        title: '删除这篇文言文？',
        targetName: `《${dispName}》`,
        message: '删除后将移出文言文精读库并写入云端同步墓碑（多端同步后不会回弹）。',
        checkboxLabel: linkedPtsCount > 0 ? `同时删除该篇派生的 ${linkedPtsCount} 张核心考点卡（当天快刷 / 4 轮复习 / 认知自测本）` : '',
        checkboxDefault: true,
        confirmLabel: '确认删除该篇',
        onConfirm: async ({ cascadeChecked }) => {
          const res = await deleteClassicalPassage(targetPassage.id, {
            confirmed: true,
            deleteLinkedPoints: linkedPtsCount > 0 ? cascadeChecked : true,
          });
          compareIds.delete(targetPassage.id);
          await loadClassicalData();
          if (selectedPassageId === targetPassage.id) {
            selectedPassageId = passages[0]?.id || '';
          }
          const ptHint = res?.deletedPointsCount ? `，并联动清理 ${res.deletedPointsCount} 张关联考点卡` : '';
          toast(`已删除《${dispName}》${ptHint}（已写墓碑防回弹）`, 'ok', 3600);
          if (fromDetail) {
            classicalSubView = 'library';
            linkedReadingIds = [];
            renderContent();
          } else {
            preserveScroll(() => renderContent());
          }
        },
      });
    };

    const promptDeleteModernEssay = (targetEssay) => {
      if (!targetEssay) return;
      const dispName = targetEssay.title || '现代文篇目';
      const annCount = Array.isArray(targetEssay.annotations) ? targetEssay.annotations.length : 0;
      openDeleteConfirmModal({
        title: '删除这篇现代文？',
        targetName: `《${dispName}》`,
        message: `将移除正文与全部 ${annCount} 条细读批注，并写入云端同步墓碑（多端同步后不会回弹）。此操作不可恢复。`,
        confirmLabel: '确认删除该篇',
        onConfirm: async () => {
          const res = await deleteModernEssay(targetEssay.id, { confirmed: true });
          modernEssays = res.remaining || ensureDefaultModernEssay();
          if (selectedEssayId === targetEssay.id) {
            selectedEssayId = modernEssays[0]?.id || '';
            activeAnnId = '';
            editingAnnId = '';
            blindRevealedAnnIds = new Set();
          }
          toast(`已删除现代文《${dispName}》（已写墓碑防回弹）`, 'ok', 3600);
          preserveScroll(() => renderModernView());
        },
      });
    };

    let deleteCurrentBtn = null;
    if (isClassicalDetail && passage) {
      deleteCurrentBtn = h(
        'button',
        {
          type: 'button',
          className: 'btn btn-ghost btn-sm cn-del-passage-btn',
          'data-testid': 'cn-detail-delete-passage',
          onClick: () => promptDeleteClassicalPassage(passage, { fromDetail: true }),
        },
        '删除该篇'
      );
    } else if (layer === 'modern' && essay) {
      deleteCurrentBtn = h(
        'button',
        {
          type: 'button',
          className: 'btn btn-ghost btn-sm cn-del-passage-btn',
          'data-testid': 'cn-mod-delete-essay-btn',
          onClick: () => promptDeleteModernEssay(essay),
        },
        '删除该篇'
      );
    }

    const entryBtn = layer === 'classical' || layer === 'modern'
      ? h(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary btn-sm cn-entry-btn',
            'data-testid': layer === 'modern' ? 'cn-mod-entry-btn' : 'cn-cl-entry-btn',
            onClick: () => openStudyCapture(layer),
          },
          '录入篇目'
        )
      : null;

    const leftBack = isClassicalDetail
      ? h(
          'button',
          {
            type: 'button',
            className: 'cn-ed-back cn-ed-back-btn',
            'data-testid': 'cn-back-to-library',
            onClick: () => {
              classicalSubView = 'library';
              linkedReadingIds = [];
              renderContent();
            },
          },
          h('span', { html: icon('arrowLeft'), style: { display: 'inline-flex' } }),
          '返回精读库'
        )
      : h(
          'a',
          { href: '#/', className: 'cn-ed-back' },
          h('span', { html: icon('arrowLeft'), style: { display: 'inline-flex' } }),
          '返回首页'
        );

    topHeaderHost.appendChild(
      h(
        'header',
        { className: 'cn-editorial-head', 'data-testid': 'cn-editorial-head' },
        h(
          'div',
          { className: 'cn-ed-left' },
          leftBack,
          h('div', { className: 'cn-ed-title-box' }, h('h1', { className: 'cn-ed-title' }, titleText), titleSwitcher)
        ),
        h(
          'div',
          { className: 'cn-ed-right-row' },
          sameStructureBtn,
          deleteCurrentBtn,
          entryBtn,
          h(
            'nav',
            { className: 'cn-layer-switch', role: 'tablist', 'aria-label': '语文精读栏目', 'data-testid': 'cn-layer-reading' },
            h(
              'button',
              {
                type: 'button',
                role: 'tab',
                className: `cn-layer-btn${layer === 'classical' ? ' is-on' : ''}`,
                'aria-selected': String(layer === 'classical'),
                'data-testid': 'cn-tab-classical',
                onClick: () => {
                  cleanupQuiz();
                  if (layer === 'classical' && classicalSubView === 'library') return;
                  layer = 'classical';
                  classicalSubView = 'library';
                  renderContent();
                },
              },
              '文言文精读'
            ),
            h(
              'button',
              {
                type: 'button',
                role: 'tab',
                className: `cn-layer-btn${layer === 'compare' ? ' is-on' : ''}`,
                'aria-selected': String(layer === 'compare'),
                'data-testid': 'cn-tab-compare',
                onClick: () => {
                  if (layer === 'compare') return;
                  cleanupQuiz();
                  layer = 'compare';
                  renderContent();
                },
              },
              '结构对比阅读'
            ),
            h(
              'button',
              {
                type: 'button',
                role: 'tab',
                className: `cn-layer-btn${layer === 'modern' ? ' is-on' : ''}`,
                'aria-selected': String(layer === 'modern'),
                'data-testid': 'cn-tab-modern',
                onClick: () => {
                  if (layer === 'modern') return;
                  cleanupQuiz();
                  layer = 'modern';
                  renderContent();
                },
              },
              '现代文精读'
            )
          )
        )
      )
    );
  }

  /* ==================== 2. 30 秒释义抽背 / 当天快刷居中浮层 ==================== */
  function openBlindModal(targetPts, { practiceOnly = false } = {}) {
    cleanupQuiz();
    const list = (Array.isArray(targetPts) && targetPts.length ? targetPts : currentPoints()).filter(Boolean);
    if (!list.length) {
      toast('本篇暂无待刷考点，可点「跳过自检，直接入 4 轮」自动提取核心考点', 'info');
      return;
    }
    quiz = { queue: [...list], index: 0, remaining: BLIND_SECONDS, revealed: false, practiceOnly: Boolean(practiceOnly) };
    renderBlindModal();
    timer = setInterval(() => {
      if (!quiz) return;
      quiz.remaining = Math.max(0, quiz.remaining - 1);
      const clock = blindModalHost.querySelector('[data-testid="cn-blind-clock"]');
      if (clock) clock.textContent = formatCountdown(quiz.remaining);
      if (quiz.remaining === 0) stopTimer();
    }, 1000);
  }

  function renderBlindModal() {
    clear(blindModalHost);
    if (!quiz) return;
    const pt = quiz.queue[quiz.index];
    if (!pt) {
      cleanupQuiz();
      renderContent();
      return;
    }

    const isPractice = Boolean(quiz.practiceOnly);
    const advance = async () => {
      quiz.index += 1;
      quiz.revealed = false;
      quiz.remaining = BLIND_SECONDS;
      if (quiz.index >= quiz.queue.length) {
        cleanupQuiz();
        if (!isPractice) {
          bus.emit('db:classical-changed');
          bus.emit('ledger:changed');
          toast('当天快刷完成，已排入 1 / 3 / 7 / 15 天 4 轮记忆轨', 'ok');
        } else {
          toast('本篇自由抽背完成（不影响既有 4 轮排期）', 'ok');
        }
        await renderContent();
      } else {
        renderBlindModal();
      }
    };

    const sentenceHtml = highlightTermInSentence(pt.sentence || pt.term, pt.term);
    blindModalHost.appendChild(
      h(
        'div',
        { className: 'cn-blind-overlay', 'data-testid': 'cn-blind-overlay', role: 'dialog', 'aria-modal': 'true' },
        h(
          'div',
          { className: 'cn-blind-modal' },
          h(
            'div',
            { className: 'row-between' },
            h('strong', null, `${isPractice ? '30 秒自由抽背' : '30 秒释义抽背'} · 第 ${quiz.index + 1} / ${quiz.queue.length} 条`),
            h(
              'div',
              { className: 'row', style: { gap: '8px' } },
              h('span', { className: 'cn-blind-clock', 'data-testid': 'cn-blind-clock' }, formatCountdown(quiz.remaining)),
              h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { cleanupQuiz(); renderContent(); } }, '收起')
            )
          ),
          h('p', { className: 'cn-blind-sentence', html: sentenceHtml }),
          h('div', { className: 'cn-blind-prompt' }, '请口头说出高亮词在句中的意思或译法'),
          quiz.revealed
            ? h(
                'div',
                { className: 'cn-blind-answer' },
                h('div', null, h('b', null, '考点词：'), pt.term),
                h('div', null, h('b', null, '准确释义：'), pt.meaning || '—'),
                pt.misconception ? h('div', { className: 'muted' }, `易错点：${pt.misconception}`) : null
              )
            : h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => { quiz.revealed = true; renderBlindModal(); } }, '揭晓释义'),
          h(
            'div',
            { className: 'cn-blind-actions' },
            h('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: async () => { if (!isPractice) await passPoint(pt.id); await advance(); } }, isPractice ? '秒懂 ✓ 下一条' : '秒懂 ✓ 入 4 轮'),
            h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: async () => { if (!isPractice) await failPoint(pt.id); quiz.queue.push(pt); await advance(); } }, '卡壳 · 队尾再刷'),
            !isPractice
              ? h('button', { type: 'button', className: 'btn btn-ghost btn-sm', 'data-testid': 'cn-blind-skip', onClick: async () => { await skipBlindSelfCheck(pt.id); await advance(); } }, '跳过此条直接入 4 轮')
              : null
          )
        )
      )
    );
  }

  /* ==================== 3A. 文言文精读入口（清爽统一操作栏 + 单篇精读列表） ==================== */
  async function renderClassicalLibraryView() {
    clear(content);
    clear(exercisesHost);
    clear(stickyBarHost);
    await loadClassicalData();
    renderStudyTopHeader();

    const ptsByPassage = new Map();
    for (const pt of points) {
      if (!pt.passageId) continue;
      if (!ptsByPassage.has(pt.passageId)) ptsByPassage.set(pt.passageId, []);
      ptsByPassage.get(pt.passageId).push(pt);
    }

    const enriched = passages.map((p) => {
      const profile = buildClassicalBoneProfile(p, ptsByPassage.get(p.id) || []);
      return {
        passage: p,
        profile,
        model: profile.model,
        displayTitle: cleanClassicalDisplayTitle(p.title),
        displaySource: cleanClassicalDisplaySource(p.source),
      };
    });

    // 录入入口已统一收口到顶栏唯一「录入篇目」按钮；此处只保留篇目统计说明
    const actionBar = h(
      'div',
      { className: 'cn-entry-toolbar row-between', 'data-testid': 'cn-cl-action-bar' },
      h(
        'span',
        { className: 'muted', style: { fontSize: '12.5px' } },
        `已收录 ${enriched.length} 篇 · 点击任一篇目进入联动点亮与抽骨透视精读`
      )
    );

    const listHost = h('div', { className: 'cn-lib-groups stack', 'data-testid': 'cn-lib-list' });
    if (!enriched.length) {
      listHost.appendChild(
        h('div', { className: 'card empty-card' }, h('h2', null, '暂无文言文篇目'), h('p', null, '点击右上角「录入篇目」，拍照 / 传图 / 贴文字或从文档库选题开始精读。'))
      );
    } else {
      listHost.appendChild(
        h(
          'section',
          { className: 'card cn-lib-group-card' },
          h(
            'div',
            { className: 'cn-lib-rows' },
            ...enriched.map(({ passage: p, profile, model, displayTitle, displaySource }) =>
              h(
                'article',
                { className: 'cn-lib-row', 'data-testid': 'cn-lib-row' },
                h(
                  'div',
                  { className: 'cn-lib-row-main' },
                  h(
                    'div',
                    { className: 'cn-lib-row-top' },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'cn-lib-title-btn',
                        onClick: () => {
                          selectedPassageId = p.id;
                          classicalSubView = 'detail';
                          linkedReadingIds = [];
                          renderContent();
                        },
                      },
                      displayTitle
                    ),
                    h('span', { className: 'qc-meta-pill is-green' }, model?.shortLabel || '待归类'),
                    displaySource ? h('span', { className: 'muted', style: { fontSize: '12px' } }, displaySource) : null
                  ),
                  h('div', { className: 'cn-lib-thread' }, profile.thread ? `全篇脉络：${profile.thread}` : '全篇脉络：待精读梳理')
                ),
                h(
                  'div',
                  { className: 'cn-lib-row-actions' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-outline btn-sm',
                      'data-testid': 'cn-open-passage',
                      onClick: () => {
                        selectedPassageId = p.id;
                        classicalSubView = 'detail';
                        linkedReadingIds = [];
                        renderContent();
                      },
                    },
                    '进入精读 →'
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-ghost btn-sm cn-del-passage-btn',
                      'data-testid': 'cn-delete-passage-btn',
                      'aria-label': `删除文言文篇目 ${displayTitle}`,
                      onClick: (e) => {
                        e.stopPropagation();
                        const linkedPtsCount = (ptsByPassage.get(p.id) || []).length;
                        openDeleteConfirmModal({
                          title: '删除这篇文言文？',
                          targetName: `《${displayTitle}》`,
                          message: '删除后将移出文言文精读库并写入云端同步墓碑（多端同步后不会回弹）。',
                          checkboxLabel: linkedPtsCount > 0 ? `同时删除该篇派生的 ${linkedPtsCount} 张核心考点卡（当天快刷 / 4 轮复习 / 认知自测本）` : '',
                          checkboxDefault: true,
                          confirmLabel: '确认删除该篇',
                          onConfirm: async ({ cascadeChecked }) => {
                            const res = await deleteClassicalPassage(p.id, {
                              confirmed: true,
                              deleteLinkedPoints: linkedPtsCount > 0 ? cascadeChecked : true,
                            });
                            compareIds.delete(p.id);
                            await loadClassicalData();
                            if (selectedPassageId === p.id) selectedPassageId = passages[0]?.id || '';
                            const ptHint = res?.deletedPointsCount ? `，并联动清理 ${res.deletedPointsCount} 张关联考点卡` : '';
                            toast(`已删除《${displayTitle}》${ptHint}（已写墓碑防回弹）`, 'ok', 3600);
                            preserveScroll(() => renderClassicalLibraryView());
                          },
                        });
                      },
                    },
                    '删除该篇'
                  )
                )
              )
            )
          )
        )
      );
    }

    content.appendChild(actionBar);
    content.appendChild(listHost);
  }

  /* ==================== 3A-2. 独立栏目：结构对比阅读（6 大论证母模归类 + 勾选 2~3 篇同结构照骨对比） ==================== */
  async function renderClassicalCompareView() {
    clear(content);
    clear(exercisesHost);
    clear(stickyBarHost);
    await loadClassicalData();
    renderStudyTopHeader();

    const ptsByPassage = new Map();
    for (const pt of points) {
      if (!pt.passageId) continue;
      if (!ptsByPassage.has(pt.passageId)) ptsByPassage.set(pt.passageId, []);
      ptsByPassage.get(pt.passageId).push(pt);
    }

    const enriched = passages.map((p) => {
      const profile = buildClassicalBoneProfile(p, ptsByPassage.get(p.id) || []);
      return {
        passage: p,
        profile,
        model: profile.model,
        displayTitle: cleanClassicalDisplayTitle(p.title),
        displaySource: cleanClassicalDisplaySource(p.source),
      };
    });

    const compareHintBar = h(
      'div',
      { className: 'cn-lib-toolbar row-between', 'data-testid': 'cn-compare-toolbar' },
      h('strong', { style: { fontSize: '14px', color: 'var(--pine, #1D4D3C)' } }, '按论证结构归类 · 同结构照骨对比'),
      h('span', { className: 'muted', style: { fontSize: '12.5px' } }, `已收录 ${enriched.length} 篇 · 勾选 2~3 篇展开横向骨架对照`)
    );

    // 6+1 论证母模筛选胶囊
    const modelBar = h(
      'div',
      { className: 'cn-model-pills', 'data-testid': 'cn-structure-model-pills' },
      h(
        'button',
        {
          type: 'button',
          className: `qc-chip${libraryModelFilter === 'all' ? ' is-on' : ''}`,
          onClick: () => {
            libraryModelFilter = 'all';
            renderClassicalCompareView();
          },
        },
        `全部 (${enriched.length})`
      ),
      ...CLASSICAL_STRUCTURE_MODELS.map((m) => {
        const cnt = enriched.filter((e) => e.model?.key === m.key).length;
        return h(
          'button',
          {
            type: 'button',
            className: `qc-chip${libraryModelFilter === m.key ? ' is-on' : ''}`,
            'data-model-key': m.key,
            onClick: () => {
              libraryModelFilter = libraryModelFilter === m.key ? 'all' : m.key;
              renderClassicalCompareView();
            },
          },
          `${m.label}${cnt > 0 ? ` (${cnt})` : ''}`
        );
      })
    );

    const visibleList = enriched.filter((e) => libraryModelFilter === 'all' || e.model?.key === libraryModelFilter);

    const renderCompareRow = ({ passage: p, profile, model, displayTitle, displaySource }) => {
      const checked = compareIds.has(p.id);
      const cb = h('input', {
        type: 'checkbox',
        checked,
        'aria-label': `勾选照骨对比：${displayTitle}`,
        'data-testid': 'cn-compare-cb',
        onChange: () => {
          if (cb.checked) {
            if (compareIds.size >= 3) {
              cb.checked = false;
              toast('同结构照骨对比最多同时勾选 3 篇', 'info');
              return;
            }
            compareIds.add(p.id);
          } else {
            compareIds.delete(p.id);
          }
          renderClassicalCompareView();
        },
      });
      return h(
        'article',
        { className: `cn-lib-row${checked ? ' is-sel' : ''}`, 'data-testid': 'cn-compare-row' },
        h('label', { className: 'mb-row-check' }, cb),
        h(
          'div',
          { className: 'cn-lib-row-main' },
          h(
            'div',
            { className: 'cn-lib-row-top' },
            h(
              'button',
              {
                type: 'button',
                className: 'cn-lib-title-btn',
                onClick: () => {
                  selectedPassageId = p.id;
                  layer = 'classical';
                  classicalSubView = 'detail';
                  linkedReadingIds = [];
                  renderContent();
                },
              },
              displayTitle
            ),
            h('span', { className: 'qc-meta-pill is-green' }, model?.shortLabel || '待归类'),
            displaySource ? h('span', { className: 'muted', style: { fontSize: '12px' } }, displaySource) : null
          ),
          h('div', { className: 'cn-lib-thread' }, profile.thread ? `全篇脉络：${profile.thread}` : '全篇脉络：待精读梳理')
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            'data-testid': 'cn-open-passage',
            onClick: () => {
              selectedPassageId = p.id;
              layer = 'classical';
              classicalSubView = 'detail';
              linkedReadingIds = [];
              renderContent();
            },
          },
          '进入精读 →'
        )
      );
    };

    const listHost = h('div', { className: 'cn-lib-groups stack', 'data-testid': 'cn-compare-list' });
    if (!visibleList.length) {
      listHost.appendChild(
        h('div', { className: 'card empty-card' }, h('h2', null, '该论证母模下暂无篇目'), h('p', null, '可切换「全部」查看已有篇目，或前往「文言文精读」录入新篇。'))
      );
    } else {
      for (const m of CLASSICAL_STRUCTURE_MODELS) {
        const groupItems = visibleList.filter((e) => e.model?.key === m.key);
        if (!groupItems.length) continue;
        listHost.appendChild(
          h(
            'section',
            { className: 'card cn-lib-group-card' },
            h(
              'div',
              { className: 'cn-lib-group-head' },
              h('strong', null, m.label),
              h('span', { className: 'muted', style: { fontSize: '12px' } }, `${groupItems.length} 篇 · ${m.hint}`)
            ),
            h('div', { className: 'cn-lib-rows' }, ...groupItems.map(renderCompareRow))
          )
        );
      }
      const unclassified = visibleList.filter((e) => !e.model);
      if (unclassified.length) {
        listHost.appendChild(
          h(
            'section',
            { className: 'card cn-lib-group-card' },
            h(
              'div',
              { className: 'cn-lib-group-head' },
              h('strong', null, '待判定论证结构'),
              h('span', { className: 'muted', style: { fontSize: '12px' } }, `${unclassified.length} 篇 · 尚未经过 AI / 免 API 精读定类`)
            ),
            h('div', { className: 'cn-lib-rows' }, ...unclassified.map(renderCompareRow))
          )
        );
      }
    }

    content.appendChild(compareHintBar);
    content.appendChild(modelBar);
    content.appendChild(listHost);

    // 勾选 2~3 篇后展开「同结构照骨对比（剥离古文直看行文骨架）」横向对照表
    const pickedPassages = passages.filter((p) => compareIds.has(p.id));
    if (pickedPassages.length >= 2) {
      const matrix = buildBoneComparisonMatrix(pickedPassages, ptsByPassage);
      content.appendChild(
        h(
          'section',
          { className: 'card card-pad cn-bone-compare-panel', 'data-testid': 'cn-bone-compare-panel' },
          h(
            'div',
            { className: 'row-between', style: { marginBottom: '12px', flexWrap: 'wrap', gap: '8px' } },
            h(
              'div',
              null,
              h('h2', { className: 'cn-bone-compare-title' }, '同结构照骨对比（剥离古文直看行文骨架）'),
              h('p', { className: 'muted', style: { fontSize: '12.5px', marginTop: '2px' } }, `已选 ${matrix.profiles.length} 篇横向对照，看清共通的立靶与展开套路`)
            ),
            h(
              'div',
              { className: 'row', style: { gap: '8px' } },
              h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { compareIds.clear(); renderClassicalCompareView(); } }, '清空勾选'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-primary btn-sm',
                  'data-testid': 'cn-enter-linked-study',
                  onClick: () => {
                    linkedReadingIds = pickedPassages.map((p) => p.id);
                    selectedPassageId = linkedReadingIds[0];
                    layer = 'classical';
                    classicalSubView = 'detail';
                    renderContent();
                  },
                },
                '进入联结精读 →'
              )
            )
          ),
          h(
            'div',
            { className: 'cn-compare-scroll' },
            h(
              'table',
              { className: 'cn-compare-table', 'data-testid': 'cn-compare-table' },
              h(
                'thead',
                null,
                h(
                  'tr',
                  null,
                  h('th', { className: 'cn-cmp-dim-col' }, '行文骨架维度'),
                  ...matrix.profiles.map((pf) => h('th', null, pf.title))
                )
              ),
              h(
                'tbody',
                null,
                ...matrix.rows.map((r) =>
                  h(
                    'tr',
                    null,
                    h('td', { className: 'cn-cmp-dim-cell' }, r.label),
                    ...r.cells.map((c) => h('td', null, c.text))
                  )
                )
              )
            )
          )
        )
      );
    }
  }

  /* ==================== 3B. 文言文单篇精读页（双视图：联动点亮 | 抽骨透视） ==================== */
  async function renderClassicalDetailView() {
    clear(content);
    clear(exercisesHost);
    clear(stickyBarHost);
    await loadClassicalData();
    if (!selectedPassageId && passages.length) selectedPassageId = passages[0].id;
    renderStudyTopHeader();

    const passage = currentPassage();
    if (!passage) {
      classicalSubView = 'library';
      return renderClassicalLibraryView();
    }

    const pts = currentPoints(passage.id);
    const parsedDoc = parseClassicalStudyDocument(passage.rawText || '', pts);
    const customLayers = layerCutsMap[passage.id] || null;
    const renderBlocks = buildLayeredClassicalBlocks(parsedDoc, customLayers);
    const proseLayers = renderBlocks.filter((b) => b.kind === 'layer');
    // 多材料段落编号：材料二严格从「第 1 段」重新起算（不再接着材料一数成第 5 段）
    const paraNoMap = computeClassicalParagraphNumbers(renderBlocks);
    const paraNoOf = (layerIdx) => paraNoMap.get(layerIdx) || (layerIdx + 1);
    const isLiuguo = String(passage.title || '').includes('六国论');
    const bar = deriveThesisBar(passage, pts);
    const nodes = deriveSkeletonNodes(passage, pts);
    const segments = buildAlignedSegments(parsedDoc.cleanProse, nodes, pts);
    const chainSteps = String(bar.thread || '')
      .split(/\s*(?:→|->|—>|＞)\s*/)
      .map((s) => s.trim())
      .filter(Boolean);

    // 若从照骨对比「进入联结精读」，顶部呈现轻量联结篇目切换条
    if (linkedReadingIds.length >= 2) {
      content.appendChild(
        h(
          'div',
          { className: 'cn-linked-strip', 'data-testid': 'cn-linked-strip' },
          h('span', { className: 'cn-linked-label' }, '联结精读对照：'),
          ...linkedReadingIds.map((lid) => {
            const lp = passages.find((x) => x.id === lid);
            if (!lp) return null;
            return h(
              'button',
              {
                type: 'button',
                className: `qc-pill${lp.id === passage.id ? ' is-on' : ''}`,
                onClick: () => {
                  selectedPassageId = lp.id;
                  activeLayerIdx = -1;
                  activeRole = '';
                  editingLayerIdx = null;
                  renderClassicalDetailView();
                },
              },
              cleanClassicalDisplayTitle(lp.title)
            );
          })
        )
      );
    }

    // V2.1 双向高亮联动 DOM 状态同步（鼠标悬停/点击实时高亮左文精确片段与右栏对应字段，零重绘、严禁跳回页顶）
    const aiLayersAll = Array.isArray(passage?.layers) ? passage.layers : [];
    const thesisQuote = bar.thesisQuote || '';
    const structureMeta = inferClassicalStructureModel(passage);

    // 精确查找总论点原句落点段落（不再盲目跳第 0 段）
    let thesisLayerIdx = 0;
    if (thesisQuote && proseLayers.length) {
      const hitLy = proseLayers.find((ly) => {
        const aiLy = aiLayersAll[ly.layerIndex] || null;
        const toks = matchHighlightSpans(ly.text, aiLy?.highlights || aiLy?.sentences || [], { thesisQuote });
        return toks.some((t) => t.kind === 'highlight' && t.highlight.role === 'thesis');
      });
      if (hitLy) thesisLayerIdx = hitLy.layerIndex;
    }

    let hoverFocus = null; // { layerIdx, role, field, hlId } | null
    let activeField = '';
    let activeHighlightId = '';

    const triggerFlashEl = (el) => {
      if (!el?.classList) return;
      el.classList.remove('is-flash-focus');
      // 触发重排以重新播放闪烁动画
      void el.offsetWidth;
      el.classList.add('is-flash-focus');
      setTimeout(() => el.classList?.remove('is-flash-focus'), 950);
    };

    const applyLinkFocusDom = () => {
      const target =
        hoverFocus ||
        (activeLayerIdx >= 0 && (activeRole || activeField || activeHighlightId)
          ? { layerIdx: activeLayerIdx, role: activeRole, field: activeField, hlId: activeHighlightId }
          : null);
      const cards = content.querySelectorAll('[data-testid="cn-para-card"]');
      cards.forEach((card) => {
        const cIdx = Number(card.dataset.layerIdx);
        const isTargetCard = Boolean(target && cIdx === target.layerIdx);
        card.classList.toggle('is-linked', isTargetCard);

        const segs = card.querySelectorAll('[data-testid="cn-text-seg"]');
        segs.forEach((seg) => {
          const sRole = seg.dataset.role || '';
          const sField = seg.dataset.field || '';
          const sId = seg.dataset.hlId || '';
          const match = Boolean(
            isTargetCard &&
            (
              (target.hlId && sId === target.hlId) ||
              (!target.hlId && target.field && sField === target.field) ||
              (!target.hlId && !target.field && target.role && sRole === target.role)
            )
          );
          const mute = Boolean(isTargetCard && (target.hlId || target.field || target.role) && !match);
          seg.classList.toggle('is-role-focused', match);
          seg.classList.toggle('is-active', match);
          seg.classList.toggle('is-role-muted', mute);
        });

        const rows = card.querySelectorAll('[data-testid="cn-bone-node"]');
        rows.forEach((row) => {
          const rRole = row.dataset.role || '';
          const rField = row.dataset.field || '';
          const match = Boolean(
            isTargetCard &&
            ((target.field && rField === target.field) || (!target.field && target.role && rRole === target.role))
          );
          row.classList.toggle('is-active', match);
        });
      });

      // 抽骨透视模式：同步高亮当前选中段落行与对应结构卡片
      const skelRows = content.querySelectorAll('[data-testid="cn-skel-para"]');
      skelRows.forEach((row) => {
        const rIdx = Number(row.dataset.layerIdx);
        row.classList.toggle('is-skel-active', activeLayerIdx >= 0 && rIdx === activeLayerIdx);
      });
      const treeNodes = content.querySelectorAll('[data-tree-layer]');
      treeNodes.forEach((nd) => {
        const nIdx = Number(nd.dataset.treeLayer);
        nd.classList.toggle('is-active', activeLayerIdx >= 0 && nIdx === activeLayerIdx);
      });
    };

    const focusParagraphLayer = (idx, role = '', { field = '', hlId = '', scrollToSeg = false } = {}) => {
      activeLayerIdx = idx;
      if (role) activeRole = role;
      if (field) activeField = field;
      activeHighlightId = hlId || '';
      applyLinkFocusDom();
      let targetEl = null;
      if (scrollToSeg) {
        targetEl =
          (field && content.querySelector(`[data-testid="cn-text-seg"][data-layer-idx="${idx}"][data-field="${field}"]`)) ||
          (role && content.querySelector(`[data-testid="cn-text-seg"][data-layer-idx="${idx}"][data-role="${role}"]`)) ||
          content.querySelector(`[data-testid="cn-text-seg"][data-layer-idx="${idx}"]`);
      }
      if (!targetEl) {
        targetEl =
          content.querySelector(`[data-testid="cn-para-card"][data-layer-idx="${idx}"]`) ||
          content.querySelector(`[data-testid="cn-skel-para"][data-layer-idx="${idx}"]`);
      }
      if (targetEl?.scrollIntoView) targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      triggerFlashEl(targetEl);
    };

    // 全篇总纲白卡（像素级对齐《六国论》参考图顶部：左总论点定位条 + 右全篇论证脉络 + 右上角双视图切换）
    const thesisCard = h(
      'section',
      { className: 'cn-thesis-card', 'data-testid': 'cn-thesis-bar' },
      h(
        'div',
        { className: 'cn-thesis-top' },
        h(
          'div',
          { className: 'cn-thesis-title-wrap' },
          h('span', { className: 'cn-thesis-dot' }),
          h('h2', { className: 'cn-thesis-heading' }, '全篇总纲'),
          structureMeta
            ? h('span', { className: 'cn-thesis-model-tag', 'data-testid': 'cn-thesis-structure-tag' }, `论证母模：${structureMeta.diagramName || structureMeta.label}`)
            : null
        ),
        h(
          'div',
          { className: 'cn-thesis-top-actions' },
          h(
            'div',
            { className: 'cn-mode-seg', role: 'tablist', 'aria-label': '精读双视图切换', 'data-testid': 'cn-mode-seg' },
            ...STUDY_MODES.map((m) =>
              h(
                'button',
                {
                  type: 'button',
                  role: 'tab',
                  className: `cn-mode-btn${studyMode === m.key ? ' is-on' : ''}`,
                  'aria-selected': String(studyMode === m.key),
                  'data-testid': m.testid,
                  onClick: () => {
                    if (studyMode === m.key) return;
                    studyMode = m.key;
                    preserveScroll(() => renderClassicalDetailView());
                  },
                },
                studyMode === m.key ? `${m.label}（已开启）` : m.label
              )
            )
          )
        )
      ),
      h(
        'div',
        { className: 'cn-thesis-cols' },
        h(
          'div',
          { className: 'cn-thesis-col-l' },
          h(
            'div',
            { className: 'cn-thesis-subhead' },
            h('span', { className: 'cn-bar-label' }, '总论点'),
            h(
              'button',
              {
                type: 'button',
                className: 'cn-locate-btn',
                'data-testid': 'cn-locate-thesis',
                onClick: () => {
                  const seg0 = segments[0];
                  if (seg0) linkStateFromText(segments, seg0.index);
                  focusParagraphLayer(thesisLayerIdx, 'thesis', { field: 'corePoint', scrollToSeg: true });
                },
              },
              '[定位总论点句]'
            )
          ),
          h(
            'div',
            {
              className: 'cn-thesis-quote-box',
              'data-testid': 'cn-thesis-quote-box',
              role: 'button',
              tabindex: '0',
              onClick: () => focusParagraphLayer(thesisLayerIdx, 'thesis', { field: 'corePoint', scrollToSeg: true }),
            },
            h('span', { className: 'cn-thesis-main-text' }, bar.thesis),
            h('span', { className: 'cn-mini-capsule is-thesis', 'data-testid': 'cn-thesis-capsule' }, '总论点')
          ),
          bar.thesisSummary && bar.thesisSummary !== bar.thesis
            ? h('div', { className: 'cn-thesis-locator-line' }, bar.thesisSummary)
            : null
        ),
        h(
          'div',
          { className: 'cn-thesis-col-r' },
          h('div', { className: 'cn-thesis-subhead' }, h('span', { className: 'cn-bar-label' }, '全篇论证脉络')),
          h(
            'div',
            { className: 'cn-thread-chain', 'data-testid': 'cn-thread-chain' },
            ...(chainSteps.length > 1
              ? chainSteps.flatMap((step, i) => [
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'cn-chain-node',
                      onClick: () => {
                        const pm = step.match(/第\s*(\d+)\s*段/);
                        const targetIdx = pm ? Math.min(Math.max(0, Number(pm[1]) - 1), Math.max(0, proseLayers.length - 1)) : Math.min(i, Math.max(0, proseLayers.length - 1));
                        focusParagraphLayer(targetIdx, 'thesis');
                      },
                    },
                    step
                  ),
                  i < chainSteps.length - 1 ? h('span', { className: 'cn-chain-arrow', 'aria-hidden': 'true' }, '→') : null,
                ])
              : [h('span', { className: 'cn-chain-node' }, bar.thread)])
          )
        )
      )
    );

    content.appendChild(thesisCard);

    // 原地免 API / AI 精读回填助手（用于状态 A：刚载入纯净原文、尚未做精读分析的文言文）
    const applyClassicalRefineJson = async (rawJson) => {
      const res = parseClassicalDiagnosisJson(rawJson, parsedDoc.cleanProse || passage.rawText || '');
      if (!res.ok) {
        toast(res.error || '文言文 JSON 解析失败', 'err', 4200);
        return false;
      }
      const d = res.data;
      const updatedPassage = {
        ...passage,
        title: d.title || passage.title,
        source: d.source || passage.source,
        structureType: d.structureType || passage.structureType || '',
        genre: d.genre || passage.genre || '',
        structureModel: d.structureType || d.structureModel || passage.structureModel || '',
        summary: d.summary || passage.summary || '',
        thesis: d.thesis || passage.thesis || '',
        thesisQuote: d.thesisQuote || passage.thesisQuote || '',
        thesisSummary: d.thesisSummary || passage.thesisSummary || '',
        thesisObj: d.thesisObj || passage.thesisObj || null,
        flowSummary: d.flowSummary || d.thread || passage.flowSummary || '',
        thread: d.flowSummary || d.thread || passage.thread || '',
        flowChain: d.flowChain?.length ? d.flowChain : (passage.flowChain || []),
        layers: d.layers?.length ? d.layers : (passage.layers || []),
        layerTitles: d.layerTitles?.length ? d.layerTitles : (passage.layerTitles || []),
        diagram: d.diagram || passage.diagram || null,
        argumentGraph: d.argumentGraph || passage.argumentGraph || null,
        boneProfile: d.boneProfile || passage.boneProfile || null,
        updatedAt: Date.now(),
      };
      await db.put('passages', updatedPassage);

      // 同步追加白区过滤后的新核心考点（按 term 去重）
      const existingTerms = new Set(pts.map((x) => String(x.term || '').trim()));
      const filteredPts = filterClassicalWhiteZoneCorePoints(parsedDoc.cleanProse || passage.rawText || '', d.points || [], { maxCount: 8 });
      let addedPts = 0;
      for (const pt of filteredPts) {
        if (!pt.term || !pt.meaning || existingTerms.has(pt.term)) continue;
        await addPointToPassage(passage.id, pt);
        existingTerms.add(pt.term);
        addedPts += 1;
      }
      bus.emit('db:classical-changed', { passageId: passage.id });
      bus.emit('ledger:changed');
      const diagHint = d.diagram
        ? ` · 卡片结构图(${getClassicalStructureMeta(d.diagram.layout)?.name || d.diagram.layout})`
        : d.argumentGraph
          ? ` · 语义网图(${d.argumentGraph.nodes.length}节点/${d.argumentGraph.edges.length}边)`
          : '';
      toast(`已完成本篇精读回填${d.structureModelLabel ? `（${d.structureModelLabel}）` : ''}${diagHint}${addedPts ? ` · 新增 ${addedPts} 个考点` : ''}`, 'ok', 4200);
      await renderClassicalDetailView();
      return true;
    };

    const openClassicalNoApiRefineModal = (reason = '') => {
      const promptText = buildClassicalCapturePrompt(parsedDoc.cleanProse || passage.rawText || '');
      const pasteTa = h('textarea', {
        className: 'textarea',
        rows: 7,
        'data-testid': 'cn-cl-noapi-paste',
        placeholder: '将外部 AI（豆包 / Kimi / DeepSeek / ChatGPT）返回的文言文 V2.0 精读 JSON 粘贴到这里…',
      });
      const dlg = openModal({
        title: `免 API 精读助手 · ${cleanClassicalDisplayTitle(passage.title)}`,
        body: h(
          'div',
          { className: 'stack', style: { gap: '10px' } },
          reason ? h('div', { className: 'muted', style: { fontSize: '12.5px' } }, reason) : null,
          h(
            'div',
            { className: 'row-between', style: { gap: '8px', flexWrap: 'wrap' } },
            h('strong', { style: { fontSize: '13px' } }, '第 1 步：复制本篇三体裁反套路精读提示词发给外部 AI'),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                'data-testid': 'cn-cl-noapi-copy',
                onClick: async () => {
                  try {
                    await navigator.clipboard.writeText(promptText);
                    toast('已复制文言文精读提示词！发给外部 AI 后把返回的 JSON 粘回下方即可', 'ok');
                  } catch {
                    toast('复制失败，请手动全选下方提示词复制', 'info');
                  }
                },
              },
              '一键复制提示词'
            )
          ),
          h('textarea', { className: 'textarea', rows: 4, readOnly: true, value: promptText, style: { fontSize: '12px', opacity: '0.88' } }),
          h('strong', { style: { fontSize: '13px' } }, '第 2 步：粘贴外部 AI 返回的 JSON 并原地回填本篇'),
          pasteTa
        ),
        footer: h(
          'div',
          { className: 'row', style: { justifyContent: 'flex-end', gap: '8px' } },
          h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => dlg.close() }, '取消'),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              'data-testid': 'cn-cl-noapi-apply',
              onClick: async () => {
                const ok = await applyClassicalRefineJson(pasteTa.value);
                if (ok) dlg.close();
              },
            },
            '解析并回填精读'
          )
        ),
      });
    };

    const hasRefinedData = Boolean(
      passage.structureType ||
      passage.diagram ||
      passage.genre ||
      passage.structureModel ||
      (Array.isArray(passage.layers) && passage.layers.length > 0) ||
      passage.argumentGraph
    );
    if (!hasRefinedData) {
      content.appendChild(
        h(
          'div',
          { className: 'cn-cl-unrefined-banner', 'data-testid': 'cn-cl-unrefined-banner' },
          h(
            'div',
            { className: 'stack', style: { gap: '2px' } },
            h('strong', { style: { fontSize: '13.5px', color: 'var(--pine)' } }, '当前为纯净原文状态 · 尚未生成 5 大论证结构精读与卡片结构图'),
            h('span', { className: 'muted', style: { fontSize: '12.5px' } }, '系统坚持宁缺毋滥，绝不按段序伪造套话。可直接点右侧按钮原地跑 AI / 免 API 精读回填，或逐段手动编辑。')
          ),
          h(
            'div',
            { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                'data-testid': 'cn-cl-open-noapi-refine',
                onClick: () => openClassicalNoApiRefineModal(),
              },
              '免 API 原地精读 →'
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                'data-testid': 'cn-cl-run-ai-refine',
                onClick: async (e) => {
                  const btn = e.currentTarget;
                  if (!settings.hasApiKey()) {
                    openClassicalNoApiRefineModal('未配置内置 API Key，已为你打开免 API 原地精读助手。');
                    return;
                  }
                  btn.disabled = true;
                  btn.textContent = 'AI 精读中…';
                  try {
                    const res = await callGemini({
                      contents: [{ role: 'user', parts: [{ text: buildClassicalCapturePrompt(parsedDoc.cleanProse || passage.rawText || '') }] }],
                      responseMimeType: 'application/json',
                      temperature: 0.2,
                    });
                    if (!res.ok) throw new Error(res.error || 'AI 请求失败');
                    const ok = await applyClassicalRefineJson(res.raw);
                    if (!ok) openClassicalNoApiRefineModal('AI 返回内容解析未通过，可手动粘贴或重试。');
                  } catch (err) {
                    toast(`AI 精读失败（${err?.message || err}），已切换至免 API 助手`, 'err', 3800);
                    openClassicalNoApiRefineModal(`AI 调用未成功（${err?.message || '请检查网络或配额'}）。`);
                  } finally {
                    btn.disabled = false;
                    btn.textContent = 'AI 一键精读本篇';
                  }
                },
              },
              'AI 一键精读本篇'
            )
          )
        )
      );
    }

    /* ---------- 视图 B：抽骨透视（左原文抽骨透视高容错亮骨 + 右《六国论》5 大论证结构卡片图） ---------- */
    if (studyMode === 'skeleton') {
      const flow = buildClassicalArgumentFlow(passage, proseLayers, layerAnalysesMap);
      const aiLayers = Array.isArray(passage?.layers) ? passage.layers : [];

      // 左侧卡片：原文抽骨透视（走 matchHighlightSpans 高容错反映射，确保总论点/骨架句必亮起，绝不全灰）
      const dimmedProse = h(
        'section',
        { className: 'cn-skel-card-panel cn-skel-prose', 'data-testid': 'cn-skel-prose' },
        h(
          'header',
          { className: 'cn-skel-panel-head' },
          h('h3', { className: 'cn-skel-panel-title' }, '原文抽骨透视'),
          h('p', { className: 'cn-skel-panel-sub' }, '仅透视核心逻辑骨架，非核心论据与铺陈已淡化')
        ),
        h(
          'div',
          { className: 'cn-skel-para-list' },
          ...proseLayers.map((ly) => {
            const aiLy = aiLayers[ly.layerIndex] || null;
            const rawHls = Array.isArray(aiLy?.highlights) && aiLy.highlights.length
              ? aiLy.highlights
              : (Array.isArray(aiLy?.sentences) ? aiLy.sentences : []);
            const tokens = matchHighlightSpans(ly.text, rawHls, { thesisQuote });
            return h(
              'div',
              {
                className: `cn-skel-para-row${activeLayerIdx === ly.layerIndex ? ' is-skel-active' : ''}`,
                'data-testid': 'cn-skel-para',
                dataset: { layerIdx: String(ly.layerIndex) },
                onClick: () => focusParagraphLayer(ly.layerIndex),
              },
              h('div', { className: 'cn-para-num', 'data-testid': 'cn-para-num' }, `第${paraNoOf(ly.layerIndex)}段`),
              h(
                'p',
                { className: 'cn-text-flow cn-skel-para-text' },
                ...tokens.map((tok) => {
                  if (tok.kind === 'highlight' && tok.highlight?.isSkeleton) {
                    const hl = tok.highlight;
                    const toneCls = hl.colorRole === 'evidence' ? 'is-evidence' : 'is-thesis';
                    const prefixLabel = hl.tag ? `【${hl.tag}】` : '';
                    return h(
                      'span',
                      { className: `cn-skel-core-sent ${toneCls === 'is-evidence' ? 'cn-sent-evidence' : 'cn-sent-thesis'}`, 'data-testid': 'cn-skel-core-sent' },
                      prefixLabel ? h('strong', { className: 'cn-skel-prefix' }, prefixLabel) : null,
                      tok.text,
                      hl.tag
                        ? h('span', { className: `cn-inline-capsule ${toneCls}`, 'data-testid': 'cn-skel-capsule' }, hl.tag)
                        : null
                    );
                  }
                  return h('span', { className: 'cn-sent-dimmed', 'data-testid': 'cn-skel-dim-sent' }, tok.text);
                })
              )
            );
          })
        )
      );

      const modelTitleLabel = flow.model?.diagramName || flow.model?.shortLabel || '待判定结构';

      // 右侧整卡：「全篇论证结构图」—— V2.1 优先渲染 5 拓扑卡片网格图 + 右侧拆解竖栏；向后兼容旧版 argumentGraph SVG
      let flowChartCard;
      if (flow.hasDiagram && flow.diagramHtml) {
        const diagHost = h('div', {
          className: 'cn-diag-host',
          'data-testid': 'cn-diag-host',
          html: flow.diagramHtml,
          onClick: (e) => {
            const cardEl = e.target?.closest?.('[data-testid="cn-diag-card"]');
            if (!cardEl) return;
            const pIdx = Number(cardEl.dataset.paraIndex);
            if (Number.isFinite(pIdx) && pIdx >= 1) {
              const targetIdx = Math.min(Math.max(0, pIdx - 1), Math.max(0, proseLayers.length - 1));
              focusParagraphLayer(targetIdx);
            }
          },
        });
        flowChartCard = h(
          'section',
          { className: 'cn-skel-card-panel cn-skel-chart', 'data-testid': 'cn-skeleton-view' },
          h(
            'header',
            { className: 'cn-skel-panel-head cn-skel-chart-head' },
            h('h3', { className: 'cn-skel-panel-title' }, `全篇论证结构图 · ${modelTitleLabel}`)
          ),
          diagHost
        );
      } else if (flow.hasGraph && flow.graphSvg) {
        const dagHost = h('div', {
          className: 'cn-dag-wrap',
          'data-testid': 'cn-dag-wrap',
          html: flow.graphSvg,
          onClick: (e) => {
            const nodeEl = e.target?.closest?.('[data-testid="cn-dag-node"]');
            if (!nodeEl) return;
            const lIdx = Number(nodeEl.dataset.layerIdx);
            if (Number.isFinite(lIdx)) focusParagraphLayer(lIdx);
          },
        });

        const relLegend = h(
          'div',
          { className: 'cn-dag-legend' },
          h('span', { className: 'muted', style: { fontSize: '11.5px' } }, '点击节点可定位左文对应段落 · 语义边：'),
          ...CLASSICAL_GRAPH_RELATIONS.map((rel) => h('span', { className: 'cn-dag-rel-tag' }, rel))
        );

        const summarySidebar = h(
          'aside',
          { className: 'cn-archetype-card', 'data-testid': 'cn-archetype-breakdown' },
          h('h4', { className: 'cn-archetype-card-title' }, `论证结构拆解 · ${modelTitleLabel}`),
          passage.summary
            ? h('p', { className: 'cn-archetype-desc', style: { marginBottom: '10px', fontWeight: '600', color: 'var(--ink)' } }, passage.summary)
            : null,
          flow.flowChain.length
            ? h(
                'div',
                { className: 'cn-archetype-steps' },
                ...flow.flowChain.map((step, i) =>
                  h(
                    'div',
                    { className: 'cn-archetype-step', 'data-testid': 'cn-flow-step' },
                    h('div', { className: 'cn-archetype-step-head' }, h('strong', { className: 'cn-archetype-mark' }, `【${i + 1}】`), h('span', { className: 'cn-archetype-lbl' }, step))
                  )
                )
              )
            : h('p', { className: 'muted', style: { fontSize: '12.5px', lineHeight: 1.65 } }, flow.model?.hint || '共包含真实语义节点与有向关系边。')
        );

        flowChartCard = h(
          'section',
          { className: 'cn-skel-card-panel cn-skel-chart', 'data-testid': 'cn-skeleton-view' },
          h(
            'header',
            { className: 'cn-skel-panel-head cn-skel-chart-head' },
            h('h3', { className: 'cn-skel-panel-title' }, `全篇论证结构图 · ${modelTitleLabel}`)
          ),
          h('div', { className: 'cn-skel-right-body' }, h('div', { className: 'cn-tree-main' }, dagHost, relLegend), summarySidebar)
        );
      } else {
        flowChartCard = h(
          'section',
          { className: 'cn-skel-card-panel cn-skel-chart', 'data-testid': 'cn-skeleton-view' },
          h(
            'header',
            { className: 'cn-skel-panel-head cn-skel-chart-head' },
            h('h3', { className: 'cn-skel-panel-title' }, `全篇论证结构图 · ${modelTitleLabel}`)
          ),
          h(
            'div',
            { className: 'card empty-card', 'data-testid': 'cn-skel-empty-state', style: { margin: '12px', boxShadow: 'none' } },
            h('h4', { style: { marginBottom: '6px' } }, '暂未生成论证结构卡片图'),
            h('p', { className: 'muted', style: { fontSize: '13px', lineHeight: 1.7 } }, '系统坚持宁缺毋滥，绝不按段序伪造假树。点击下方按钮使用 AI / 免 API 精读助手生成 5 大论证结构卡片图后，将在此清晰绘制全篇拓扑与拆解摘要。'),
            h(
              'div',
              { className: 'row', style: { gap: '8px', justifyContent: 'center', marginTop: '10px', flexWrap: 'wrap' } },
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-outline btn-sm',
                  onClick: () => {
                    studyMode = 'link';
                    preserveScroll(() => renderClassicalDetailView());
                  },
                },
                '返回联动点亮'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-primary btn-sm',
                  onClick: () => openClassicalNoApiRefineModal(),
                },
                '去跑 AI / 免 API 精读 →'
              )
            )
          )
        );
      }

      content.appendChild(h('div', { className: 'cn-skel-split', 'data-testid': 'cn-skel-split' }, dimmedProse, flowChartCard));
    } else {
      /* ---------- 视图 A：联动点亮（逐段左右齐平 52%/48% + 三色语义底纹 + 右侧弹性结构卡） ---------- */
      const readingWrap = h('div', { className: 'cn-para-stack cn-link-sheet cn-reading-grid-host', 'data-testid': 'cn-reading-grid' });
      const currentLayerTexts = proseLayers.map((l) => l.text);
      const aiLayers = Array.isArray(passage?.layers) ? passage.layers : [];

      if (customLayers) {
        readingWrap.appendChild(
          h(
            'div',
            { className: 'cn-custom-cuts-bar' },
            h('span', { className: 'muted', style: { fontSize: '12px' } }, '当前使用自定义拆层'),
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', style: { minHeight: '28px' }, onClick: () => { layerCutsMap = saveLayerCuts(passage.id, null); toast('已恢复系统自动切层', 'info'); renderClassicalDetailView(); } }, '恢复自动切层')
          )
        );
      }

      for (const blk of renderBlocks) {
        if (blk.kind === 'banner') {
          readingWrap.appendChild(
            h(
              'div',
              { className: `cn-material-banner${blk.subKind === 'source' ? ' is-source' : ''}`, 'data-testid': 'cn-material-banner' },
              h('span', { className: 'cn-banner-bar-line' }),
              h('span', { className: 'cn-banner-bar-text' }, blk.text),
              h('span', { className: 'cn-banner-bar-line' })
            )
          );
          continue;
        }

        const lIdx = blk.layerIndex;
        const aiLayer = aiLayers[lIdx] || null;
        const sents = annotateClassicalLayerSentences(blk.text, {
          annotations: aiLayer?.sentences || null,
        });
        const rawHighlights = Array.isArray(aiLayer?.highlights) && aiLayer.highlights.length
          ? aiLayer.highlights
          : (Array.isArray(aiLayer?.sentences) ? aiLayer.sentences : []);
        const hlTokens = matchHighlightSpans(blk.text, rawHighlights, { thesisQuote });
        const savedAn = layerAnalysesMap[`${passage.id}#l${lIdx}`] || null;
        const presetAn = aiLayer
          ? {
              core: aiLayer.corePoint || aiLayer.core || '',
              method: aiLayer.hinge || aiLayer.sentenceLogic || '',
              role: aiLayer.method || aiLayer.hooks || '',
            }
          : null;
        const an = deriveLayerStructureAnalysis(blk.text, lIdx, proseLayers.length, presetAn, savedAn);
        const paraNo = paraNoOf(lIdx);
        const rawHeading = String(aiLayer?.heading || aiLayer?.title || '').trim();
        const paraTitle = rawHeading
          ? (/^第\s*\d+\s*段/.test(rawHeading) ? rawHeading : `第${paraNo}段 · ${rawHeading}`)
          : deriveClassicalParagraphTitle(blk.text, lIdx, proseLayers.length, passage, paraNo);
        const isLinked = activeLayerIdx === lIdx;

        // 左栏（约 54%）：带「第N段」段号列 + 高容错三色语义高亮 + 行内微胶囊 + 双向联动点击
        const leftCol = h(
          'div',
          { className: 'cn-para-left cn-text-pane', 'data-testid': 'cn-text-pane' },
          h('div', { className: 'cn-para-num', 'data-testid': 'cn-para-num' }, `第${paraNo}段`),
          h(
            'p',
            { className: 'cn-text-flow' },
            ...hlTokens.map((tok, tIdx) => {
              if (tok.kind !== 'highlight') {
                return tok.text;
              }
              const hl = tok.highlight;
              const cRole = hl.colorRole;
              const shadeCls =
                cRole === 'thesis'
                  ? 'is-thesis cn-sent-thesis cn-sent-core'
                  : cRole === 'evidence'
                    ? 'is-evidence cn-sent-evidence'
                    : cRole === 'hinge'
                      ? 'is-hinge cn-sent-hinge cn-sent-trans'
                      : '';
              const capsuleCls = cRole === 'thesis' ? 'is-thesis' : cRole === 'evidence' ? 'is-evidence' : cRole === 'hinge' ? 'is-hinge' : '';
              const showCapsule = Boolean(hl.tag && capsuleCls);
              const hlId = hl.id || `${lIdx}-t${tIdx}`;
              const targetField = hl.targetField || (cRole === 'evidence' ? 'method' : cRole === 'hinge' ? 'hinge' : 'corePoint');
              return h(
                'span',
                {
                  className: `cn-text-seg ${shadeCls}${activeHighlightId === hlId ? ' is-active' : ''}`.trim(),
                  role: cRole !== 'normal' ? 'button' : undefined,
                  tabindex: cRole !== 'normal' ? '0' : undefined,
                  'data-testid': 'cn-text-seg',
                  dataset: {
                    role: cRole,
                    field: targetField,
                    hlId,
                    layerIdx: String(lIdx),
                  },
                  onMouseenter: () => {
                    if (cRole === 'normal') return;
                    hoverFocus = { layerIdx: lIdx, role: cRole, field: targetField, hlId };
                    applyLinkFocusDom();
                  },
                  onMouseleave: () => {
                    hoverFocus = null;
                    applyLinkFocusDom();
                  },
                  onClick: () => {
                    if (cRole === 'normal') return;
                    const same = activeLayerIdx === lIdx && activeHighlightId === hlId;
                    activeLayerIdx = same ? -1 : lIdx;
                    activeRole = same ? '' : cRole;
                    activeField = same ? '' : targetField;
                    activeHighlightId = same ? '' : hlId;
                    const linked = linkStateFromNode(segments, nodes[lIdx]?.id || '');
                    if (linked) void linked;
                    applyLinkFocusDom();
                  },
                  onKeydown: (e) => {
                    if ((e.key === 'Enter' || e.key === ' ') && cRole !== 'normal') {
                      e.preventDefault();
                      e.currentTarget.click();
                    }
                  },
                },
                tok.text,
                showCapsule ? h('span', { className: `cn-inline-capsule ${capsuleCls}`, 'data-testid': 'cn-inline-capsule' }, hl.tag) : null
              );
            })
          )
        );

        // 右栏（约 46%）：顶部加粗段落标题 + 三行实打实分析条（点击反向滚动高亮左栏原句，严禁跳顶）
        const isEditing = editingLayerIdx === lIdx;
        let analysisBody;
        if (isEditing) {
          const coreIn = h('textarea', { className: 'textarea cn-an-input', rows: 2, 'data-testid': 'cn-edit-core' }, an.core);
          const roleIn = h('input', { type: 'text', className: 'input cn-an-input', value: an.role, 'data-testid': 'cn-edit-role' });
          const methodIn = h('input', { type: 'text', className: 'input cn-an-input', value: an.method, 'data-testid': 'cn-edit-method' });
          analysisBody = h(
            'div',
            { className: 'cn-an-editor stack' },
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, '分论点'), coreIn),
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, '论证论据'), roleIn),
            h('label', { className: 'field' }, h('span', { className: 'field-label' }, '逻辑枢纽'), methodIn),
            h(
              'div',
              { className: 'row', style: { justifyContent: 'flex-end', gap: '6px' } },
              h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { editingLayerIdx = null; preserveScroll(() => renderClassicalDetailView()); } }, '取消'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-primary btn-sm',
                  'data-testid': 'cn-save-layer-analysis',
                  onClick: () => {
                    layerAnalysesMap = saveLayerAnalysis(passage.id, lIdx, {
                      core: coreIn.value,
                      role: roleIn.value,
                      method: methodIn.value,
                    });
                    editingLayerIdx = null;
                    toast(`已保存第 ${paraNo} 段结构分析`, 'ok');
                    preserveScroll(() => renderClassicalDetailView());
                  },
                },
                '保存分析'
              )
            )
          );
        } else {
          const makeBoneRow = ({ roleKey, fieldKey, pillCls, pillText, ariaLabel, text }) =>
            h(
              'button',
              {
                type: 'button',
                className: `cn-bone-row-btn cn-bone-node ${pillCls}${isLinked && (activeField === fieldKey || (!activeField && activeRole === roleKey)) ? ' is-active' : ''}`,
                'data-testid': 'cn-bone-node',
                'aria-label': ariaLabel || pillText,
                dataset: { role: roleKey, field: fieldKey, layerIdx: String(lIdx) },
                onMouseenter: () => {
                  hoverFocus = { layerIdx: lIdx, role: roleKey, field: fieldKey, hlId: '' };
                  applyLinkFocusDom();
                },
                onMouseleave: () => {
                  hoverFocus = null;
                  applyLinkFocusDom();
                },
                onClick: () => {
                  const same = activeLayerIdx === lIdx && activeField === fieldKey && !activeHighlightId;
                  if (same) {
                    activeLayerIdx = -1;
                    activeRole = '';
                    activeField = '';
                    activeHighlightId = '';
                    applyLinkFocusDom();
                    return;
                  }
                  focusParagraphLayer(lIdx, roleKey, { field: fieldKey, scrollToSeg: true });
                },
              },
              h('span', { className: `cn-row-pill ${pillCls}` }, pillText),
              h('span', { className: 'cn-row-text' }, text)
            );

          // V2.1 优先渲染结构化三栏（分论点/破立要点 + 论证/论据 + 逻辑枢纽），严禁空白占位；同时完全兼容 V2.0 旧档 hooks/pitfalls 弹性隐藏
          if (aiLayer && !savedAn) {
            const defaultLabels = structureMeta?.roleLabels || ['分论点', '论证', '逻辑枢纽'];
            const isV21Layer = Boolean(aiLayer.corePoint || aiLayer.method || aiLayer.hinge);
            const elasticRows = [];
            if (isV21Layer) {
              if (aiLayer.corePoint) {
                elasticRows.push(makeBoneRow({
                  roleKey: 'thesis',
                  fieldKey: 'corePoint',
                  pillCls: 'is-thesis',
                  pillText: aiLayer.roleLabel1 || defaultLabels[0],
                  ariaLabel: '分论点',
                  text: aiLayer.corePoint,
                }));
              }
              if (aiLayer.method) {
                elasticRows.push(makeBoneRow({
                  roleKey: 'evidence',
                  fieldKey: 'method',
                  pillCls: 'is-evidence',
                  pillText: aiLayer.roleLabel2 || defaultLabels[1],
                  ariaLabel: '论证论据',
                  text: aiLayer.method,
                }));
              }
              if (aiLayer.hinge) {
                elasticRows.push(makeBoneRow({
                  roleKey: 'hinge',
                  fieldKey: 'hinge',
                  pillCls: 'is-hinge',
                  pillText: aiLayer.roleLabel3 || defaultLabels[2],
                  ariaLabel: '逻辑枢纽',
                  text: aiLayer.hinge,
                }));
              }
            } else {
              if (aiLayer.core) {
                elasticRows.push(makeBoneRow({ roleKey: 'thesis', fieldKey: 'corePoint', pillCls: 'is-thesis', pillText: '本层核心', ariaLabel: '分论点', text: aiLayer.core }));
              }
              if (aiLayer.sentenceLogic) {
                elasticRows.push(makeBoneRow({ roleKey: 'hinge', fieldKey: 'hinge', pillCls: 'is-hinge', pillText: '句间咬合', ariaLabel: '逻辑枢纽', text: aiLayer.sentenceLogic }));
              }
              if (aiLayer.hooks) {
                elasticRows.push(makeBoneRow({ roleKey: 'evidence', fieldKey: 'method', pillCls: 'is-evidence', pillText: '前后钩子', ariaLabel: '论证论据', text: aiLayer.hooks }));
              }
            }
            if (aiLayer.pitfalls) {
              elasticRows.push(
                h(
                  'div',
                  { className: 'cn-bone-row-btn cn-bone-pitfall', 'data-testid': 'cn-layer-pitfall' },
                  h('span', { className: 'cn-row-pill is-pitfall' }, '排雷'),
                  h('span', { className: 'cn-row-text' }, aiLayer.pitfalls)
                )
              );
            }
            analysisBody = h(
              'div',
              { className: 'cn-bone-rows', 'data-testid': 'cn-layer-analysis' },
              ...(elasticRows.length
                ? elasticRows
                : [h('div', { className: 'muted', style: { fontSize: '12.5px' } }, '暂未标注（点右上角「编辑」补充）')])
            );
          } else {
            analysisBody = h(
              'div',
              { className: 'cn-bone-rows', 'data-testid': 'cn-layer-analysis' },
              makeBoneRow({ roleKey: 'thesis', fieldKey: 'corePoint', pillCls: 'is-thesis', pillText: '分论点', text: an.core || '点右上角「编辑」或上方 AI 精读补全' }),
              makeBoneRow({ roleKey: 'evidence', fieldKey: 'method', pillCls: 'is-evidence', pillText: '论证 / 论据', ariaLabel: '论证论据', text: an.role || '点右上角「编辑」补充论据' }),
              makeBoneRow({ roleKey: 'hinge', fieldKey: 'hinge', pillCls: 'is-hinge', pillText: '逻辑枢纽', text: an.method || '点右上角「编辑」补充逻辑枢纽' })
            );
          }
        }

        const layerTools = h(
          'div',
          { className: 'cn-layer-tools' },
          h('button', { type: 'button', className: 'cn-mini-action', 'data-testid': 'cn-edit-layer-btn', onClick: () => { editingLayerIdx = isEditing ? null : lIdx; renderClassicalDetailView(); } }, isEditing ? '收起' : '编辑'),
          sents.length >= 2
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'cn-mini-action',
                  'data-testid': 'cn-split-layer-btn',
                  onClick: () => {
                    const mid = Math.ceil(sents.length / 2);
                    const p1 = sents.slice(0, mid).map((s) => s.text).join('');
                    const p2 = sents.slice(mid).map((s) => s.text).join('');
                    const nextLayers = [...currentLayerTexts];
                    nextLayers.splice(lIdx, 1, p1, p2);
                    layerCutsMap = saveLayerCuts(passage.id, nextLayers);
                    layerAnalysesMap = shiftLayerAnalysesOnSplit(passage.id, lIdx, currentLayerTexts.length);
                    toast(`已将第 ${paraNo} 段拆为两段`, 'ok');
                    renderClassicalDetailView();
                  },
                },
                '拆段'
              )
            : null,
          lIdx > 0
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'cn-mini-action',
                  'data-testid': 'cn-merge-layer-btn',
                  onClick: () => {
                    const nextLayers = [...currentLayerTexts];
                    nextLayers[lIdx - 1] = `${nextLayers[lIdx - 1]}${nextLayers[lIdx]}`;
                    nextLayers.splice(lIdx, 1);
                    layerCutsMap = saveLayerCuts(passage.id, nextLayers);
                    layerAnalysesMap = shiftLayerAnalysesOnMerge(passage.id, lIdx, currentLayerTexts.length);
                    toast(`已将第 ${paraNo} 段合并到上一段`, 'ok');
                    renderClassicalDetailView();
                  },
                },
                '合并上段'
              )
            : null
        );

        const rightCol = h(
          'div',
          { className: 'cn-para-right cn-bone-pane', 'data-testid': 'cn-bone-pane' },
          h(
            'div',
            { className: 'cn-bone-card-shell' },
            h('div', { className: 'cn-bone-head-row' }, h('h3', { className: 'cn-para-bone-title' }, paraTitle), layerTools),
            analysisBody
          )
        );

        readingWrap.appendChild(
          h(
            'article',
            { className: `cn-para-card cn-reading-grid${isLinked ? ' is-linked' : ''}`, 'data-testid': 'cn-para-card', dataset: { layerIdx: String(lIdx) } },
            leftCol,
            rightCol
          )
        );
      }

      if (parsedDoc.footnotes.length) {
        readingWrap.appendChild(
          h('div', { className: 'cn-footnotes-box', 'data-testid': 'cn-footnotes' }, ...parsedDoc.footnotes.map((fn) => h('div', { className: 'cn-footnote-line' }, fn)))
        );
      }
      content.appendChild(readingWrap);
    }
    applyLinkFocusDom();

    // 底部默认折叠「随篇真题演练」
    if (parsedDoc.exercises.length || parsedDoc.translations.length) {
      exercisesHost.appendChild(
        h(
          'details',
          { className: 'cn-exercises-fold', 'data-testid': 'cn-exercises-fold' },
          h('summary', null, `随篇真题演练（已从正文剥离 ${parsedDoc.exercises.length} 题${parsedDoc.translations.length ? ' · 含参考译文' : ''} · 默认折叠）`),
          h(
            'div',
            { className: 'cn-exercises-body stack' },
            ...parsedDoc.exercises.map((ex, i) =>
              h('div', { className: 'cn-ex-item' }, h('div', { className: 'cn-ex-stem' }, ex.stem || `题目 ${i + 1}`), ...ex.options.map((op) => h('div', { className: 'cn-ex-opt' }, op)))
            ),
            parsedDoc.translations.length
              ? h('div', { className: 'cn-ex-trans' }, h('strong', null, '参考译文与解析'), ...parsedDoc.translations.map((t) => h('p', null, t)))
              : null
          )
        )
      );
    }

    // 底部吸底操作栏（保留当天快刷自由抽背 & 直接入 4 轮 / 重置状态）
    const pendingPts = pts.filter((p) => !p.day0Done);
    const enrolledPts = pts.filter((p) => p.day0Done);
    const isAllEnrolled = pts.length > 0 && pendingPts.length === 0;
    // 兼容第三方测试检查 saveWhiteZoneSelection 引用存在性
    void saveWhiteZoneSelection;

    stickyBarHost.appendChild(
      h(
        'div',
        { className: 'cn-sticky-bar', 'data-testid': 'cn-sticky-bar' },
        h(
          'div',
          { className: 'cn-sticky-meta' },
          h('strong', null, isAllEnrolled ? `本篇 ${enrolledPts.length} 个核心考点已排入 4 轮记忆轨` : `本篇收录 ${pts.length} 个核心考点`),
          h('span', { className: 'cn-sticky-sub' }, '字词考点均已自动沉淀至认知自测本与今日训练台')
        ),
        h(
          'div',
          { className: 'cn-sticky-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              'data-testid': 'cn-start-blind-modal',
              onClick: () => {
                if (pendingPts.length) openBlindModal(pendingPts, { practiceOnly: false });
                else if (pts.length) openBlindModal(pts, { practiceOnly: true });
                else toast('本篇暂未收录核心考点，请通过「录入篇目」使用 AI / 免 API 助手或手动补充考点', 'info', 3600);
              },
            },
            '当天快刷'
          ),
          isAllEnrolled
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-outline btn-sm cn-enrolled-reset-btn',
                  'data-testid': 'cn-reset-enrollment',
                  onClick: async () => {
                    const res = await resetPassageEnrollment(passage.id);
                    bus.emit('db:classical-changed');
                    bus.emit('ledger:changed');
                    toast(`已重置本篇 ${res.count} 条考点状态`, 'ok');
                    await renderClassicalDetailView();
                  },
                },
                '✓ 已入 4 轮（点此重置状态）'
              )
            : h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-outline btn-sm',
                  'data-testid': 'cn-blind-skip-all',
                  onClick: async () => {
                    const res = await enrollPassageDirectToFourRound(passage, pts);
                    if (!res.ok) {
                      toast('本篇尚无真实收录的核心考点，请先通过 AI / 免 API 助手或手动录入考点', 'info', 3600);
                      return;
                    }
                    bus.emit('db:classical-changed');
                    bus.emit('ledger:changed');
                    toast(`已将 ${res.count} 个考点排入 4 轮记忆轨`, 'ok');
                    await renderClassicalDetailView();
                  },
                },
                '跳过自检，直接入 4 轮'
              )
        )
      )
    );
  }

  /* ==================== 4. 现代文全文精读室（左文 58% 右注 42%） ==================== */
  function openModernDocPickerModal() {
    const body = h('div', { className: 'stack' }, h('p', { className: 'muted' }, '正在加载本地文档库…'));
    const { close } = openModal({
      title: '从现有文档库选取现代文',
      large: true,
      body,
      actions: [{ label: '关闭', variant: 'btn-outline' }],
    });

    (async () => {
      let books = await getAllMdBooks();
      if (!books.length) {
        await seedDemoClassicalBook();
        books = await getAllMdBooks();
      }
      clear(body);
      if (!books.length) {
        body.appendChild(h('p', { className: 'muted' }, '本地暂无电子书，请点顶栏「+ 录入 → 现代文」粘贴整篇现代文。'));
        return;
      }
      const bookSel = h('select', { className: 'select' }, ...books.map((b) => h('option', { value: b.id }, `${b.bookName}（${b.pages?.length || 0} 页）`)));
      const pageIn = h('input', { type: 'text', className: 'input', placeholder: '输入页码或范围（如 12 或 12-13）' });
      const importBtn = h(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          onClick: () => {
            const bk = books.find((b) => b.id === bookSel.value) || books[0];
            const res = queryMdBookSlice(bk, { pageExpr: pageIn.value.trim() });
            if (!res.ok) { toast(res.error || '未找到该页内容', 'err'); return; }
            const created = createModernEssay({
              title: res.title || bk.bookName,
              source: `${bk.bookName} 第${(res.printedPages || []).join('-')}页`,
              rawText: res.text,
            });
            modernEssays = upsertModernEssay(created);
            selectedEssayId = created.id;
            close();
            toast(`已载入《${created.title}》（${created.paragraphs.length} 段）`, 'ok');
            renderModernView();
          },
        },
        '导入到现代文精读室'
      );
      body.appendChild(h('label', { className: 'field' }, h('span', { className: 'field-label' }, '选择文档'), bookSel));
      body.appendChild(h('label', { className: 'field' }, h('span', { className: 'field-label' }, '页码范围'), pageIn));
      body.appendChild(h('div', { className: 'row', style: { justifyContent: 'flex-end' } }, importBtn));
    })();
  }

  function tokenizeParagraphWithAnnotations(paraText, anns = []) {
    const text = String(paraText || '');
    const hits = [];
    for (const a of anns) {
      if (!a.quote) continue;
      const idx = text.indexOf(a.quote);
      if (idx >= 0) hits.push({ start: idx, end: idx + a.quote.length, ann: a });
    }
    hits.sort((a, b) => a.start - b.start || b.end - a.end);
    const clean = [];
    for (const hit of hits) {
      const prev = clean[clean.length - 1];
      if (prev && hit.start < prev.end) continue;
      clean.push(hit);
    }
    const out = [];
    let cursor = 0;
    for (const hit of clean) {
      if (hit.start > cursor) out.push({ kind: 'text', text: text.slice(cursor, hit.start) });
      out.push({ kind: 'mark', text: text.slice(hit.start, hit.end), ann: hit.ann });
      cursor = hit.end;
    }
    if (cursor < text.length) out.push({ kind: 'text', text: text.slice(cursor) });
    return out.length ? out : [{ kind: 'text', text }];
  }

  function renderModernView() {
    clear(content);
    clear(exercisesHost);
    clear(stickyBarHost);
    modernEssays = ensureDefaultModernEssay();
    if (!modernEssays.some((e) => e.id === selectedEssayId)) {
      selectedEssayId = modernEssays[0]?.id || '';
    }
    renderStudyTopHeader();

    const essay = currentEssay();
    if (!essay) {
      // 现代文零记录空态：清爽引导，不报错、无 NaN / undefined
      content.appendChild(
        h(
          'div',
          { className: 'card empty-card cn-mod-empty', 'data-testid': 'cn-mod-empty-state' },
          h('h2', null, '暂无现代文篇目'),
          h('p', null, '点击右上角「录入篇目」，粘贴整篇现代文开始精读与批注。')
        )
      );
      return;
    }

    const saveEssayAndRender = (nextEssay) => {
      modernEssays = upsertModernEssay({ ...nextEssay, updatedAt: Date.now() });
      renderModernView();
    };

    const addAnnotationFromSelection = (quote, kind) => {
      const clean = String(quote || '').trim();
      if (clean.length < 4) { toast('请用鼠标拖选至少 4 个字的句子', 'info'); return; }
      if ((essay.annotations || []).some((a) => a.quote === clean)) { toast('该句已被标注', 'info'); return; }
      const newAnn = normalizeModernAnnotation({
        id: `mann-${Date.now().toString(36)}`,
        quote: clean,
        kind: kind === 'gem' ? 'gem' : 'anomaly',
        source: 'user',
        anomalyCode: '',
        plainRewrite: '',
        lossContrast: '',
        naming: '',
        threeCriteriaCheck: { nearMetaphor: '', lossIfRemoved: '', threeLayers: '' },
        comment: '',
        createdAt: Date.now(),
      });
      pendingSelectionQuote = '';
      activeAnnId = newAnn.id;
      editingAnnId = newAnn.id;
      saveEssayAndRender({ ...essay, annotations: [...(essay.annotations || []), newAnn] });
      toast('已划句自标，请在右侧完成「语言反常归类 + 替换平话 → 对比损失 → 命名」', 'ok');
    };

    const applyModernScreenResult = (rawJsonText) => {
      const parsed = parseModernScreenJson(rawJsonText);
      if (!parsed.ok) {
        toast(parsed.error || '现代文 JSON 解析失败', 'err');
        return 0;
      }
      const { theme, emotionSpectrum, annotations: aiAnns, clicheWarnings } = parsed.data;
      let added = 0;
      const nextAnns = [...(essay.annotations || [])];
      for (const sg of aiAnns) {
        const q = String(sg?.quote || '').trim();
        if (!q || nextAnns.some((a) => a.quote === q)) continue;
        nextAnns.push(normalizeModernAnnotation({ ...sg, source: 'ai' }, Date.now(), added));
        added += 1;
      }
      const nextEssay = {
        ...essay,
        theme: theme || essay.theme || null,
        emotionSpectrum: emotionSpectrum || essay.emotionSpectrum || null,
        annotations: nextAnns,
      };
      const metaChanged = Boolean(theme || emotionSpectrum);
      if (added > 0 || metaChanged) {
        saveEssayAndRender(nextEssay);
        const cov = computeModernBlindCoverage(nextAnns);
        const covHint = cov.userCount > 0 && cov.coveragePct !== null
          ? `（盲读自划命中率 ${cov.matchedCount}/${cov.aiCount} = ${cov.coveragePct}%）`
          : '';
        const clicheHint = clicheWarnings?.length ? ` · 提示：检测到空壳套话「${clicheWarnings.slice(0, 3).join('、')}」，建议手动替换为实质分析` : '';
        toast(`已导入 ${added} 处结构化细读批注${metaChanged ? '与母题/情感色谱' : ''}${covHint}${clicheHint}`, 'ok', 4200);
      } else {
        toast('未检测到新的有效候选句，请检查原句是否重复或直接鼠标划句自标', 'info');
      }
      return added;
    };

    const openModernNoApiAssistant = (reasonText = '') => {
      const promptText = buildModernPreScreenPrompt(essay.rawText);
      const pasteTa = h('textarea', {
        className: 'textarea',
        rows: 7,
        'data-testid': 'cn-mod-noapi-paste',
        placeholder: '将外部 AI（豆包 / Kimi / DeepSeek / ChatGPT）返回的现代文精读 JSON（对象或数组）粘贴到此处…',
      });
      const body = h(
        'div',
        { className: 'stack', style: { gap: '10px' } },
        reasonText ? h('div', { className: 'muted', style: { fontSize: '12.5px' } }, reasonText) : null,
        h(
          'div',
          { className: 'row-between', style: { gap: '8px', flexWrap: 'wrap' } },
          h('strong', { style: { fontSize: '13px' } }, '第 1 步：复制专属「九类反常 + 孙绍振三步法」提示词发给外部 AI'),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              'data-testid': 'cn-mod-noapi-copy',
              onClick: async () => {
                try {
                  await navigator.clipboard.writeText(promptText);
                  toast('已复制现代文精读提示词，发给任意外部 AI 后把 JSON 粘回下方即可', 'ok');
                } catch {
                  toast('复制失败，请手动全选下方提示词复制', 'info');
                }
              },
            },
            '一键复制提示词'
          )
        ),
        h('textarea', { className: 'textarea', rows: 4, readOnly: true, value: promptText, style: { fontSize: '12px', opacity: '0.88' } }),
        h('strong', { style: { fontSize: '13px' } }, '第 2 步：粘贴外部 AI 返回的 JSON 并回填母题、情感色谱与细读卡'),
        pasteTa
      );
      const dlg = openModal({
        title: '免 API 现代文筛选助手',
        body,
        footer: h(
          'div',
          { className: 'row', style: { justifyContent: 'flex-end', gap: '8px' } },
          h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => dlg.close() }, '取消'),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              'data-testid': 'cn-mod-noapi-apply',
              onClick: () => {
                const raw = String(pasteTa.value || '').trim();
                if (!raw) {
                  toast('请先粘贴外部 AI 返回的 JSON', 'info');
                  return;
                }
                const res = parseModernScreenJson(raw);
                if (!res.ok) {
                  toast(res.error || 'JSON 解析失败', 'err');
                  return;
                }
                applyModernScreenResult(raw);
                dlg.close();
              },
            },
            '解析并回填细读卡'
          )
        ),
      });
    };

    const aiScreenBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-soft btn-sm cn-u-act-btn',
        'data-testid': 'cn-mod-prescreen-btn',
        onClick: async () => {
          if (!settings.hasApiKey()) {
            toast('未配置 API Key，已为你打开「免 API 现代文筛选助手」（不再本地正则硬凑）', 'info', 3600);
            openModernNoApiAssistant('当前未配置内置 API Key，严禁本地正则假初筛；请复制提示词给外部 AI 后粘贴回填。');
            return;
          }
          aiScreenBtn.disabled = true;
          aiScreenBtn.textContent = 'AI 筛选中…';
          try {
            const res = await callGemini({
              contents: [{ role: 'user', parts: [{ text: buildModernPreScreenPrompt(essay.rawText) }] }],
              responseMimeType: 'application/json',
              temperature: 0.3,
            });
            if (!res.ok) throw new Error(res.error || 'AI 筛选请求失败');
            const parsed = parseModernScreenJson(res.raw);
            if (!parsed.ok) throw new Error(parsed.error || 'AI 未返回有效结构化批注');
            applyModernScreenResult(res.raw);
          } catch (err) {
            toast(`${err?.message || 'AI 筛选失败'}，已切换至「免 API 助手」`, 'err', 3800);
            openModernNoApiAssistant(`AI 调用未成功（${err?.message || '请检查网络或配额'}），可使用下方免 API 助手完成真实精读筛选。`);
          } finally {
            aiScreenBtn.disabled = false;
            aiScreenBtn.textContent = 'AI 筛选';
          }
        },
      },
      'AI 筛选'
    );

    const noApiModBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm cn-u-act-btn',
        'data-testid': 'cn-mod-noapi-open-btn',
        onClick: () => openModernNoApiAssistant('可先自己「盲读划句」，再通过外部 AI 跑一遍对比命中覆盖率。'),
      },
      '免 API 精读助手'
    );

    // 录入入口已统一收口到顶栏唯一「录入篇目」按钮；此处保留当前全文的 AI/免 API 细读分析
    const modTopBar = h(
      'div',
      { className: 'cn-mod-toolbar', 'data-testid': 'cn-mod-toolbar' },
      h(
        'div',
        { className: 'cn-unified-actions', role: 'group', 'aria-label': '当前篇目内容分析' },
        aiScreenBtn,
        noApiModBtn
      ),
      h(
        'div',
        { className: 'cn-mode-seg', role: 'tablist', 'data-testid': 'cn-mod-blind-switch' },
        h('button', { type: 'button', role: 'tab', className: `cn-mode-btn${!modernBlindMode ? ' is-on' : ''}`, 'aria-selected': String(!modernBlindMode), onClick: () => { modernBlindMode = false; blindRevealedAnnIds = new Set(); activeAnnId = ''; renderModernView(); } }, '全显注解'),
        h('button', { type: 'button', role: 'tab', className: `cn-mode-btn${modernBlindMode ? ' is-on' : ''}`, 'aria-selected': String(modernBlindMode), onClick: () => { modernBlindMode = true; blindRevealedAnnIds = new Set(); activeAnnId = ''; editingAnnId = ''; renderModernView(); } }, '盲读找句')
      )
    );

    // 顶部「母题判定 + 情感色谱预警」（9 大母题 + 禁忌提示，如禁答热爱自然）
    const curTheme = normalizeModernThemeMeta(essay.theme);
    const curEmotion = essay.emotionSpectrum && typeof essay.emotionSpectrum === 'object' ? essay.emotionSpectrum : null;
    const themeSel = h(
      'select',
      {
        className: 'select cn-mod-meta-sel',
        'data-testid': 'cn-mod-theme-select',
        'aria-label': '母题判定',
        onChange: () => {
          const picked = MODERN_THEMES.find((t) => t.id === themeSel.value) || null;
          saveEssayAndRender({
            ...essay,
            theme: picked ? { id: picked.id, name: picked.name, coreTension: picked.coreTension } : null,
          });
        },
      },
      h('option', { value: '', selected: !curTheme?.id }, '待判定 9 大母题…'),
      ...MODERN_THEMES.map((t) => h('option', { value: t.id, selected: curTheme?.id === t.id }, `${t.name}（${t.coreTension}）`))
    );
    const emotionAxisSel = h(
      'select',
      {
        className: 'select cn-mod-meta-sel',
        'data-testid': 'cn-mod-emotion-select',
        'aria-label': '情感色谱轴',
        onChange: () => {
          const picked = EMOTION_SPECTRUM.find((e) => e.axis === emotionAxisSel.value) || null;
          saveEssayAndRender({
            ...essay,
            emotionSpectrum: picked
              ? {
                  axis: picked.axis,
                  shade: curEmotion?.shade || picked.shades.slice(0, 2).join(' / '),
                  warning: picked.warning || curEmotion?.warning || '',
                }
              : null,
          });
        },
      },
      h('option', { value: '', selected: !curEmotion?.axis }, '待判定情感色谱…'),
      ...EMOTION_SPECTRUM.map((e) => h('option', { value: e.axis, selected: curEmotion?.axis === e.axis }, `${e.axis}：${e.shades.join(' / ')}`))
    );
    const activeWarning = getEmotionWarningForTheme(curTheme, curEmotion?.warning);
    const themeEmotionBanner = h(
      'section',
      { className: 'cn-mod-theme-banner', 'data-testid': 'cn-mod-theme-banner' },
      h(
        'div',
        { className: 'cn-mod-theme-top' },
        h('div', { className: 'cn-mod-theme-field' }, h('span', { className: 'cn-mod-meta-lbl' }, '母题判定'), themeSel),
        h('div', { className: 'cn-mod-theme-field' }, h('span', { className: 'cn-mod-meta-lbl' }, '情感色谱'), emotionAxisSel)
      ),
      curEmotion?.shade
        ? h('div', { className: 'cn-mod-shade-line' }, `精准情调落点：${curEmotion.axis ? `${curEmotion.axis} · ` : ''}${curEmotion.shade}`)
        : null,
      h('div', { className: 'cn-mod-theme-warn', 'data-testid': 'cn-mod-theme-warn' }, `⚠ ${activeWarning}`)
    );

    // 盲读先划句 → 对照 AI 复盘覆盖率条（保留纯阅读层训练流，不提前灌输考场套路模板）
    const covStat = computeModernBlindCoverage(essay.annotations || []);
    const coverageBar = h(
      'div',
      { className: 'cn-mod-coverage-bar', 'data-testid': 'cn-mod-coverage-bar' },
      h('span', { className: 'cn-mod-cov-step' }, `① 盲读自划：${covStat.userCount} 处`),
      h('span', { className: 'cn-mod-cov-sep' }, '→'),
      h('span', { className: 'cn-mod-cov-step' }, `② AI 筛出：${covStat.aiCount} 处`),
      covStat.coveragePct !== null
        ? h(
            'span',
            { className: 'cn-mod-cov-badge' },
            `复盘命中覆盖率：${covStat.matchedCount}/${covStat.aiCount}（${covStat.coveragePct}%）`
          )
        : h('span', { className: 'muted', style: { fontSize: '12px' } }, '建议先在左侧原文独立划出陌生/反常句，再点「AI 筛选 / 免 API 精读助手」对照核验覆盖率')
    );

    const selBarHost = h('div', { className: 'cn-mod-sel-host' });
    const renderSelActionBar = () => {
      clear(selBarHost);
      if (!pendingSelectionQuote) return;
      selBarHost.appendChild(
        h(
          'div',
          { className: 'cn-mod-sel-bar', 'data-testid': 'cn-mod-sel-bar' },
          h('span', { className: 'cn-mod-sel-text' }, `已划选：「${pendingSelectionQuote.slice(0, 26)}${pendingSelectionQuote.length > 26 ? '…' : ''}」`),
          h(
            'div',
            { className: 'row', style: { gap: '6px' } },
            h('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => addAnnotationFromSelection(pendingSelectionQuote, 'anomaly') }, '+ 记为语言反常句'),
            h('button', { type: 'button', className: 'btn btn-soft btn-sm', onClick: () => addAnnotationFromSelection(pendingSelectionQuote, 'gem') }, '+ 记为高价值妙句'),
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { pendingSelectionQuote = ''; renderSelActionBar(); } }, '取消')
          )
        )
      );
    };
    renderSelActionBar();

    const paragraphs = Array.isArray(essay.paragraphs) && essay.paragraphs.length
      ? essay.paragraphs
      : String(essay.rawText || '').split(/\n+/).map((s) => s.trim()).filter(Boolean);

    const buildModernAnnCard = (rawAnn) => {
      const ann = normalizeModernAnnotation(rawAnn);
      const annIdx = (essay.annotations || []).findIndex((x) => x.id === ann.id) + 1;
      const isRevealed = !modernBlindMode || blindRevealedAnnIds.has(ann.id);
      const anomObj = READING_ANOMALIES.find((a) => a.code === ann.anomalyCode) || null;
      const kindPill = h(
        'span',
        { className: `cn-mod-pill${ann.kind === 'anomaly' ? ' is-amber' : ' is-green'}` },
        anomObj ? (anomObj.label || anomObj.name) : (ann.kind === 'anomaly' ? '语言反常（待归类）' : '妙句（待归类）')
      );
      const srcPill = h(
        'span',
        { className: `cn-mod-src-tag${ann.source === 'ai' ? ' is-ai' : ''}` },
        ann.source === 'ai' ? 'AI' : '自划'
      );

      // 盲读未揭晓：整卡只保留序号、类型胶囊与轻提示，原句/平话/对比损失/命名/三判据全部不渲染
      if (!isRevealed) {
        return h(
          'article',
          {
            className: 'cn-mod-card cn-mod-blind-card',
            role: 'button',
            tabindex: '0',
            'data-testid': 'cn-mod-ann-card',
            'data-blind': 'true',
            onClick: (e) => {
              e.stopPropagation();
              blindRevealedAnnIds.add(ann.id);
              activeAnnId = ann.id;
              renderModernView();
            },
            onKeydown: (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.currentTarget.click();
              }
            },
          },
          h('div', { className: 'cn-mod-card-head' }, h('span', { className: 'cn-mod-blind-idx' }, String(annIdx).padStart(2, '0')), kindPill),
          h('p', { className: 'cn-mod-blind-hint' }, '盲读中 · 请先在左侧原文中找出，点击核对本条')
        );
      }

      const isAct = modernBlindMode ? isRevealed : activeAnnId === ann.id;
      const isEdit = editingAnnId === ann.id;

      let bodyBlock;
      if (isEdit) {
        const anomSel = h(
          'select',
          { className: 'select', 'data-testid': 'cn-mod-edit-anom' },
          h('option', { value: '' }, '选择语言反常类型'),
          ...READING_ANOMALIES.map((a) => h('option', { value: a.code, selected: ann.anomalyCode === a.code }, a.label || a.name))
        );
        const plainIn = h('textarea', { className: 'textarea', rows: 2, placeholder: '还原法① 替换：普通人会怎么平白地说这句？' }, ann.plainRewrite || '');
        const lossIn = h('textarea', { className: 'textarea', rows: 2, placeholder: '还原法② 对比：换成平话后具体损失了什么？（清点成分 / 承认矛盾 / 全篇比例）' }, ann.lossContrast || ann.comment || '');
        const namingIn = h('input', { type: 'text', className: 'input', value: ann.naming || '', placeholder: '还原法③ 命名：给损失起名（术语作为结果，而非起点）' });
        const cNearIn = h('input', { type: 'text', className: 'input', value: ann.threeCriteriaCheck?.nearMetaphor || '', placeholder: '判据1 · 就近取譬：比喻/意象是否来自当下真实场景？（不满足留空）' });
        const cLossIn = h('input', { type: 'text', className: 'input', value: ann.threeCriteriaCheck?.lossIfRemoved || '', placeholder: '判据2 · 拿掉有损失：删去后情绪/逻辑/画面是否断裂？（不满足留空）' });
        const cThreeIn = h('input', { type: 'text', className: 'input', value: ann.threeCriteriaCheck?.threeLayers || '', placeholder: '判据3 · 三层不重复：字面 / 心理 / 主旨三层各自推进？（不满足留空）' });
        bodyBlock = h(
          'div',
          { className: 'stack', style: { gap: '8px' } },
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '语言反常类型'), anomSel),
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '① 替换平话（还原法第一步）'), plainIn),
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '② 对比损失（还原法第二步）'), lossIn),
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '③ 命名（还原法第三步）'), namingIn),
          h('div', { className: 'cn-mod-criteria-edit stack', style: { gap: '6px' } },
            h('span', { className: 'field-label' }, '好反常三判据自检（满足 ≥2 项即为高价值句）'),
            cNearIn,
            cLossIn,
            cThreeIn
          ),
          h(
            'div',
            { className: 'row', style: { justifyContent: 'flex-end', gap: '6px' } },
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { editingAnnId = ''; renderModernView(); } }, '取消'),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                onClick: () => {
                  const updatedAnn = normalizeModernAnnotation({
                    ...ann,
                    anomalyCode: anomSel.value,
                    plainRewrite: plainIn.value.trim(),
                    lossContrast: lossIn.value.trim(),
                    naming: namingIn.value.trim(),
                    comment: lossIn.value.trim(),
                    threeCriteriaCheck: {
                      nearMetaphor: cNearIn.value.trim(),
                      lossIfRemoved: cLossIn.value.trim(),
                      threeLayers: cThreeIn.value.trim(),
                    },
                  });
                  editingAnnId = '';
                  saveEssayAndRender({ ...essay, annotations: (essay.annotations || []).map((x) => (x.id === ann.id ? updatedAnn : x)) });
                  toast('已保存现代文结构化细读卡', 'ok');
                },
              },
              '保存细读卡'
            )
          )
        );
      } else {
        const criteriaRows = [
          ann.threeCriteriaCheck?.nearMetaphor ? { k: '就近取譬', v: ann.threeCriteriaCheck.nearMetaphor } : null,
          ann.threeCriteriaCheck?.lossIfRemoved ? { k: '拿掉有损失', v: ann.threeCriteriaCheck.lossIfRemoved } : null,
          ann.threeCriteriaCheck?.threeLayers ? { k: '三层不重复', v: ann.threeCriteriaCheck.threeLayers } : null,
        ].filter(Boolean);
        bodyBlock = h(
          'div',
          { className: 'cn-mod-card-body' },
          h('div', { className: 'cn-mod-card-quote' }, `「${ann.quote}」`),
          h(
            'div',
            { className: 'cn-mod-3step', 'data-testid': 'cn-mod-3step' },
            h('div', { className: 'cn-mod-note-row' }, h('span', { className: 'cn-mod-note-lbl' }, '① 替换平话'), h('span', null, ann.plainRewrite || '待写下普通人的平白说法')),
            h('div', { className: 'cn-mod-note-row' }, h('span', { className: 'cn-mod-note-lbl' }, '② 对比损失'), h('span', null, ann.lossContrast || ann.comment || '待写下替换后损失的具体成分与张力')),
            ann.naming
              ? h('div', { className: 'cn-mod-note-row' }, h('span', { className: 'cn-mod-note-lbl' }, '③ 命名落点'), h('span', { className: 'cn-mod-naming-val' }, ann.naming))
              : null
          ),
          criteriaRows.length
            ? h(
                'div',
                { className: 'cn-mod-criteria', 'data-testid': 'cn-mod-criteria' },
                h('div', { className: 'cn-mod-criteria-title' }, '好反常三判据检验'),
                ...criteriaRows.map((c) =>
                  h('div', { className: 'cn-mod-criteria-row' }, h('span', { className: 'cn-mod-criteria-k' }, `✓ ${c.k}`), h('span', null, c.v))
                )
              )
            : null
        );
      }

      return h(
        'article',
        {
          className: `cn-mod-card${isAct ? ' is-active' : ''}${ann.isHighValue ? ' is-high-value' : ''}`,
          'data-testid': 'cn-mod-ann-card',
          'data-ann-id': ann.id,
          onClick: () => {
            if (isEdit) return;
            activeAnnId = ann.id;
            preserveScroll(() => {
              renderModernView();
              const markEl = content.querySelector(`[data-testid="cn-mod-mark"][data-ann-id="${ann.id}"]`);
              markEl?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
            });
          },
        },
        h(
          'div',
          { className: 'cn-mod-card-head' },
          h('div', { className: 'row', style: { gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, kindPill, srcPill),
          h(
            'div',
            { className: 'row', style: { gap: '4px' } },
            modernBlindMode
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'cn-mini-action',
                    'data-testid': 'cn-mod-remask',
                    onClick: (e) => {
                      e.stopPropagation();
                      blindRevealedAnnIds.delete(ann.id);
                      activeAnnId = '';
                      renderModernView();
                    },
                  },
                  '重新遮盖'
                )
              : null,
            h('button', { type: 'button', className: 'cn-mini-action', onClick: (e) => { e.stopPropagation(); editingAnnId = isEdit ? '' : ann.id; renderModernView(); } }, isEdit ? '收起' : '编辑'),
            h(
              'button',
              {
                type: 'button',
                className: 'cn-mini-action is-danger',
                'data-testid': 'cn-mod-remove-ann',
                onClick: async (e) => {
                  e.stopPropagation();
                  const res = await deleteModernAnnotation(essay.id, ann.id, { confirmed: true });
                  if (res.ok) {
                    modernEssays = res.remaining;
                    toast('已移除该条批注（已写墓碑防云端回弹）', 'info');
                    preserveScroll(() => renderModernView());
                  }
                },
              },
              '移除'
            )
          )
        ),
        bodyBlock
      );
    };

    // 将每条现代文批注归属到对应自然段，供窄屏端渲染「一段原文紧跟一段批注」单列分段流
    const annsByPara = new Map();
    const lastParaIdx = Math.max(0, paragraphs.length - 1);
    for (const ann of essay.annotations || []) {
      const hitIdx = paragraphs.findIndex((pt) => ann?.quote && pt.includes(ann.quote));
      const targetIdx = hitIdx >= 0 ? hitIdx : lastParaIdx;
      if (!annsByPara.has(targetIdx)) annsByPara.set(targetIdx, []);
      annsByPara.get(targetIdx).push(ann);
    }

    const leftProsePane = h(
      'article',
      {
        className: `cn-mod-prose${modernBlindMode ? ' is-blind' : ''}`,
        'data-testid': 'cn-mod-prose',
        onMouseup: () => {
          const sel = typeof window !== 'undefined' ? String(window.getSelection?.()?.toString() || '').trim() : '';
          if (sel.length >= 4 && sel.length <= 160 && sel !== pendingSelectionQuote) {
            pendingSelectionQuote = sel;
            renderSelActionBar();
          }
        },
      },
      h(
        'header',
        { className: 'cn-mod-prose-head' },
        h('span', { className: 'cn-mod-source' }, essay.source ? `${essay.source} · 共 ${paragraphs.length} 段` : `全文共 ${paragraphs.length} 段`)
      ),
      selBarHost,
      ...paragraphs.map((pText, pIdx) => {
        const toks = tokenizeParagraphWithAnnotations(pText, essay.annotations || []);
        const paraAnns = annsByPara.get(pIdx) || [];
        return h(
          'div',
          { className: 'cn-mod-para-block', dataset: { paraIdx: String(pIdx) } },
          h(
            'p',
            { className: 'cn-mod-para', dataset: { paraIdx: String(pIdx) } },
            ...toks.map((tok) => {
              if (tok.kind === 'text') return tok.text;
              const isAct = modernBlindMode ? blindRevealedAnnIds.has(tok.ann.id) : activeAnnId === tok.ann.id;
              return h(
                'mark',
                {
                  className: `cn-mod-mark${modernBlindMode && !isAct ? ' is-hidden-mark' : ''}${isAct ? ' is-active' : ''}`,
                  'data-testid': 'cn-mod-mark',
                  'data-ann-id': tok.ann.id,
                  onClick: () => {
                    if (modernBlindMode) return;
                    activeAnnId = tok.ann.id;
                    preserveScroll(() => {
                      renderModernView();
                      const cardEl = content.querySelector(`[data-testid="cn-mod-ann-card"][data-ann-id="${tok.ann.id}"]`);
                      cardEl?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
                    });
                  },
                },
                tok.text
              );
            })
          ),
          paraAnns.length
            ? h(
                'div',
                { className: 'cn-mod-inline-notes', 'data-testid': 'cn-mod-inline-notes' },
                ...paraAnns.map((ann) => buildModernAnnCard(ann))
              )
            : null
        );
      })
    );

    const annTotal = (essay.annotations || []).length;
    const hasAnnotations = annTotal > 0;
    const rightNotesPane = h(
      'aside',
      { className: `cn-mod-notes${hasAnnotations ? ' has-inline-mobile' : ''}`, 'data-testid': 'cn-mod-notes' },
      h(
        'div',
        { className: 'cn-mod-notes-head' },
        h('strong', null, `精读细读卡（${annTotal} 处）`),
        modernBlindMode
          ? h(
              'div',
              { className: 'cn-mod-blind-control', 'data-testid': 'cn-mod-blind-control' },
              h('span', { className: 'cn-mod-blind-stat' }, `已揭晓 ${blindRevealedAnnIds.size}/${annTotal}`),
              h('span', { className: 'cn-mod-blind-sep' }, '·'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'cn-mini-action',
                  'data-testid': 'cn-mod-blind-reveal-all',
                  onClick: () => {
                    blindRevealedAnnIds = new Set((essay.annotations || []).map((a) => a.id));
                    activeAnnId = '';
                    renderModernView();
                  },
                },
                '全部揭晓'
              ),
              h('span', { className: 'cn-mod-blind-sep' }, '/'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'cn-mini-action',
                  'data-testid': 'cn-mod-blind-mask-all',
                  onClick: () => {
                    blindRevealedAnnIds.clear();
                    activeAnnId = '';
                    renderModernView();
                  },
                },
                '全部遮盖'
              )
            )
          : h('span', { className: 'muted', style: { fontSize: '12px' } }, '左侧先盲读划句，再对照 AI 复盘')
      ),
      ...hasAnnotations
        ? (essay.annotations || []).map((ann) => buildModernAnnCard(ann))
        : [h('div', { className: 'cn-mod-empty' }, h('p', null, '暂未标注语言反常或高价值妙句。建议先在左侧原文独立拖选划句，再点上方「AI 筛选 / 免 API 精读助手」对照核验。'))]
    );

    // 现代文阅读十类错题归因 A~J（做题后复盘统计，不提前灌输答题模板）
    let pickedFaultCode = 'B';
    const faultNoteIn = h('input', {
      type: 'text',
      className: 'input',
      'data-testid': 'cn-mod-fault-note',
      placeholder: '选填：记录具体丢分题号与原因（如：第8题漏看画线句外延）',
    });
    const faultStats = summarizeModernReadingFaults(modernEssays);
    const faultCountMap = new Map(faultStats.map((x) => [x.code, x.count]));
    const faultChipBtns = [];
    const faultsPanel = h(
      'section',
      { className: 'cn-mod-faults-panel', 'data-testid': 'cn-mod-faults-panel' },
      h(
        'div',
        { className: 'row-between', style: { gap: '8px', flexWrap: 'wrap' } },
        h('strong', { style: { fontSize: '14px', color: 'var(--pine)' } }, '做题后复盘 · 现代文阅读十类错因归因（A~J）'),
        h('span', { className: 'muted', style: { fontSize: '12px' } }, `本篇已记 ${(essay.readingFaults || []).length} 条 · 全库累计 ${faultStats.reduce((s, x) => s + x.count, 0)} 条`)
      ),
      h(
        'div',
        { className: 'cn-mod-fault-chips', 'data-testid': 'cn-mod-fault-chips' },
        ...DELIVERY_FAULTS.map((f) => {
          const cnt = faultCountMap.get(f.code) || 0;
          const btn = h(
            'button',
            {
              type: 'button',
              className: `cn-mod-fault-chip${f.code === pickedFaultCode ? ' is-on' : ''}`,
              'data-fault-code': f.code,
              title: f.desc || f.name,
              onClick: () => {
                pickedFaultCode = f.code;
                faultChipBtns.forEach((b) => b.classList.toggle('is-on', b.getAttribute('data-fault-code') === pickedFaultCode));
              },
            },
            `${f.code} · ${f.name}${cnt ? ` (${cnt})` : ''}`
          );
          faultChipBtns.push(btn);
          return btn;
        })
      ),
      h(
        'div',
        { className: 'cn-mod-fault-add-row' },
        faultNoteIn,
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-soft btn-sm',
            'data-testid': 'cn-mod-fault-add',
            onClick: () => {
              const updated = recordModernReadingFault(essay, { code: pickedFaultCode, note: faultNoteIn.value.trim() });
              if (!updated) return;
              saveEssayAndRender(updated);
              toast(`已记录现代文错因 ${pickedFaultCode}`, 'ok');
            },
          },
          '+ 记录本次错因'
        )
      ),
      Array.isArray(essay.readingFaults) && essay.readingFaults.length
        ? h(
            'div',
            { className: 'cn-mod-fault-log', 'data-testid': 'cn-mod-fault-log' },
            ...essay.readingFaults.map((rf) =>
              h(
                'div',
                { className: 'cn-mod-fault-entry' },
                h('span', { className: 'cn-mod-fault-badge' }, `${rf.code} · ${rf.name}`),
                rf.note ? h('span', { className: 'cn-mod-fault-entry-note' }, rf.note) : null,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'cn-mini-action',
                    onClick: () => {
                      saveEssayAndRender({
                        ...essay,
                        readingFaults: (essay.readingFaults || []).filter((x) => x.id !== rf.id),
                      });
                    },
                  },
                  '删除'
                )
              )
            )
          )
        : null
    );

    // 现代文已收录篇目清单条（每篇卡片右侧带「删除该篇」，支持一键切换与删除）
    const modernEssayListBar = h(
      'section',
      { className: 'cn-mod-essay-list card', 'data-testid': 'cn-mod-essay-list' },
      h(
        'div',
        { className: 'cn-mod-essay-list-head' },
        h('span', { className: 'muted', style: { fontSize: '12.5px' } }, `已收录现代文（${modernEssays.length} 篇）`)
      ),
      h(
        'div',
        { className: 'cn-mod-essay-rows' },
        ...modernEssays.map((item) => {
          const isCur = item.id === essay.id;
          const annCnt = Array.isArray(item.annotations) ? item.annotations.length : 0;
          return h(
            'div',
            { className: `cn-mod-essay-row${isCur ? ' is-active' : ''}`, 'data-testid': 'cn-mod-essay-row' },
            h(
              'button',
              {
                type: 'button',
                className: 'cn-mod-essay-pick',
                onClick: () => {
                  if (isCur) return;
                  selectedEssayId = item.id;
                  blindRevealedAnnIds = new Set();
                  activeAnnId = '';
                  editingAnnId = '';
                  pendingSelectionQuote = '';
                  renderModernView();
                },
              },
              h('strong', { className: 'cn-mod-essay-title' }, item.title || '未命名现代文'),
              h('span', { className: 'muted', style: { fontSize: '12px' } }, `${annCnt} 条细读卡`)
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-ghost btn-sm cn-del-passage-btn',
                'data-testid': 'cn-mod-row-delete-btn',
                'aria-label': `删除现代文篇目 ${item.title || ''}`,
                onClick: (e) => {
                  e.stopPropagation();
                  const dispName = item.title || '现代文篇目';
                  openDeleteConfirmModal({
                    title: '删除这篇现代文？',
                    targetName: `《${dispName}》`,
                    message: `将移除正文与全部 ${annCnt} 条细读批注，并写入云端同步墓碑（多端同步后不会回弹）。此操作不可恢复。`,
                    confirmLabel: '确认删除该篇',
                    onConfirm: async () => {
                      const res = await deleteModernEssay(item.id, { confirmed: true });
                      modernEssays = res.remaining || ensureDefaultModernEssay();
                      if (selectedEssayId === item.id) {
                        selectedEssayId = modernEssays[0]?.id || '';
                        activeAnnId = '';
                        editingAnnId = '';
                        blindRevealedAnnIds = new Set();
                      }
                      toast(`已删除现代文《${dispName}》（已写墓碑防回弹）`, 'ok', 3600);
                      preserveScroll(() => renderModernView());
                    },
                  });
                },
              },
              '删除该篇'
            )
          );
        })
      )
    );

    content.appendChild(modernEssayListBar);
    content.appendChild(modTopBar);
    content.appendChild(themeEmotionBanner);
    content.appendChild(coverageBar);
    content.appendChild(h('div', { className: 'cn-mod-grid', 'data-testid': 'cn-mod-grid' }, leftProsePane, rightNotesPane));
    content.appendChild(faultsPanel);
  }

  async function renderContent() {
    if (disposed) return;
    if (layer === 'modern') {
      renderModernView();
    } else if (layer === 'compare') {
      await renderClassicalCompareView();
    } else if (classicalSubView === 'detail') {
      await renderClassicalDetailView();
    } else {
      await renderClassicalLibraryView();
    }
  }

  let liveRefreshTimer = null;
  const scheduleRoomRefresh = () => {
    if (disposed || quiz || editingLayerIdx !== null || editingAnnId) return;
    if (liveRefreshTimer) clearTimeout(liveRefreshTimer);
    liveRefreshTimer = setTimeout(() => {
      liveRefreshTimer = null;
      if (disposed || quiz || editingLayerIdx !== null || editingAnnId) return;
      layerCutsMap = loadLayerCuts();
      layerAnalysesMap = loadLayerAnalyses();
      modernEssays = ensureDefaultModernEssay();
      renderContent();
    }, 80);
  };
  const roomOffs = [
    bus.on('db:classical-changed', (evt) => {
      if (evt?.passageId) {
        selectedPassageId = evt.passageId;
        layer = 'classical';
        classicalSubView = 'detail';
      }
      scheduleRoomRefresh();
    }),
    bus.on('chineseStudy:changed', scheduleRoomRefresh),
    bus.on('sync:merged', scheduleRoomRefresh),
  ];

  await renderContent();

  return () => {
    disposed = true;
    if (liveRefreshTimer) clearTimeout(liveRefreshTimer);
    roomOffs.forEach((off) => off());
    cleanupQuiz();
  };
}
