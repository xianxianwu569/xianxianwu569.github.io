/**
 * V2.2 语文精读室核心视图（#/read/study）
 *
 * 1. 文言文精读库与结构对比阅读（5 大论证结构归类 + 同结构照骨对比）：
 *    - 仅收议论文入精读库，非议论文只抽核心词句活用入快刷与次日 4 轮复习；
 *    - 5 种论证结构：总分并列 / 破立结合 / 正反对比 / 借事寓理 / 层进推因。
 *
 * 2. 文言文单篇精读页（纯净单屏联动结构网图页 · 左右 50% / 50%）：
 *    - 顶栏：真实篇名·作者 +「议论文」徽章 + 5 选 1 论证结构徽章 + 右侧轻量操作（删除该篇 / 退出精读），彻底移除 AI 精读与免 API 触发入口；
 *    - 左栏「原文联动精读」：严格按入库锁定的物理分段从第 1 段起渲染，五色句内高亮 + 极简身份小标（总论点/归结警示、分论点、论据、论证、逻辑词）；
 *    - 右栏「全篇结构网图」：可视化逻辑知识网图（卡片节点 + 带逻辑标签的折线/虚线箭头，并列/对比横向分叉），点击双向高亮联动且严禁跳顶；
 *    - 零冗余总纲框、零双模式切换、零数理黑话，所有 AI / 免 API 分析前置到录入处一步解决。
 *
 * 3. 现代文全文精读室（左文 58% 右注 42%）：
 *    - 宣纸全文精读 + 极简 4~5 字纯中文反常标签 + 孙绍振三步还原（替换→对比→命名）+ 全显注解 | 盲读找句。
 */
import { h, clear } from '../../core/dom.js';
import { preserveScroll } from '../../core/scroll-guard.js';
import { db } from '../../core/db.js';
import { bus } from '../../core/bus.js';
import { settings } from '../../core/settings.js';
import { passPoint, failPoint, deleteClassicalPassage } from '../../core/classical.js';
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
  formatDisplayTitle,
  inferClassicalStructureModel,
  buildClassicalBoneProfile,
  buildBoneComparisonMatrix,
  computeClassicalParagraphNumbers,
  buildClassicalArgumentFlow,
  highlightTermInSentence,
  formatCountdown,
  skipBlindSelfCheck,
  parseClassicalStudyDocument,
  buildLayeredClassicalBlocks,
  loadLayerCuts,
  loadLayerAnalyses,
  saveWhiteZoneSelection,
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
  stripModernReadingQuestions,
} from '../../core/chinese-study.js';
import { openQuickCaptureModal } from '../../components/quick-capture-modal.js?v=36';
import { openModal, openDeleteConfirmModal } from '../../components/modal.js';
import { icon } from '../../components/icons.js';
import { toast } from '../../components/toast.js';
import {
  GENRE_LABELS,
  ARG_TYPE_LABELS,
  formatClassicalDisplayTitle,
  loadClassicalBookmarks,
  aggregateBookmarks,
} from '../../core/classical-structure-v3.js';
import {
  renderClassicalV3DetailBody,
  renderClassicalBookmarksView,
  renderClassicalVocabCardsView,
} from './classical-v3-ui.js';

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
  const initLayer = routeParams?.layer || query.layer || '';
  const initSub = routeParams?.sub || query.sub || '';
  let layer = initLayer === 'modern' ? 'modern' : initLayer === 'compare' ? 'compare' : 'classical';
  let classicalSubView = (initLayer === 'bookmarks' || initSub === 'bookmarks')
    ? 'bookmarks'
    : initSub === 'vocab'
      ? 'vocab'
      : (query.id || routeParams?.id ? 'detail' : 'library'); // 'library' | 'detail' | 'vocab' | 'bookmarks'
  let disposed = false;
  let timer = null;

  // 文言文精读库与单篇状态
  let passages = [];
  let points = [];
  let selectedPassageId = query.id || routeParams?.id || '';
  let libraryModelFilter = query.model || 'all';
  let compareIds = new Set();
  let linkedReadingIds = []; // 从照骨对比「进入联结精读」携带的篇目列表
  let activeParaIndex = -1;
  let layerCutsMap = loadLayerCuts();
  let layerAnalysesMap = loadLayerAnalyses();
  let quiz = null;

  // 现代文全文精读状态
  let modernEssays = ensureDefaultModernEssay();
  let selectedEssayId = query.essayId || routeParams?.essayId || '';
  // 现代文两级结构：有 essayId（或已选中）→ detail；否则 → library（目录列表）
  let modernSubView = selectedEssayId ? 'detail' : 'library'; // 'library' | 'detail'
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

  function isV3ClassicalRecord(passage) {
    return Boolean(passage?.analysisV3 && typeof passage.analysisV3 === 'object');
  }

  function isMultiClassicalRecord(passage) {
    const v3 = passage?.analysisV3;
    return Boolean(
      v3?.genre === 'multi' ||
      (Array.isArray(v3?.materials) && v3.materials.length >= 2) ||
      passage?.genre === 'multi' ||
      (Array.isArray(passage?.materials) && passage.materials.length >= 2)
    );
  }

  function formatClassicalRowTitle(passage, fallback = '未命名篇目') {
    if (isMultiClassicalRecord(passage) || isV3ClassicalRecord(passage)) {
      return formatClassicalDisplayTitle(passage, fallback);
    }
    return formatDisplayTitle(cleanClassicalDisplayTitle(passage?.title), { fallback });
  }

  function formatClassicalHeadTitle(passage) {
    if (isMultiClassicalRecord(passage) || isV3ClassicalRecord(passage)) {
      return formatClassicalDisplayTitle(passage, isMultiClassicalRecord(passage) ? '多材料文言精读' : '文言文精读');
    }
    const rawTitle = cleanClassicalDisplayTitle(passage?.title || '文言文精读');
    const wrapped = formatDisplayTitle(rawTitle, { fallback: '文言文精读' });
    const cleanSrc = cleanClassicalDisplaySource(passage?.source || '');
    const authorPart = cleanSrc ? cleanSrc.split(/[·・\s/]/).map((s) => s.trim()).filter(Boolean)[0] || '' : '';
    if (authorPart && authorPart.length <= 6 && !wrapped.includes(authorPart)) {
      return `${wrapped} · ${authorPart}`;
    }
    return wrapped;
  }

  function renderStudyTopHeader() {
    clear(topHeaderHost);
    const passage = currentPassage();
    const essay = currentEssay();

    const isClassicalDetail = layer === 'classical' && classicalSubView === 'detail' && Boolean(passage);
    const isModernDetail = layer === 'modern' && modernSubView === 'detail' && Boolean(essay);
    const titleText =
      layer === 'modern'
        ? isModernDetail
          ? formatDisplayTitle(essay?.title, { fallback: '现代文精读' })
          : '现代文精读'
        : layer === 'compare'
          ? '结构对比阅读'
          : isClassicalDetail
            ? formatClassicalHeadTitle(passage)
            : '文言文精读';

    // 轻量篇名右侧下拉箭头：仅在精读室（详情）内展示，目录列表页无需切换
    let titleSwitcher = null;
    if (isModernDetail && modernEssays.length > 1) {
      titleSwitcher = buildLightweightTitleSwitcher(
        modernEssays.map((e) => ({ id: e.id, label: formatDisplayTitle(e.title, { fallback: '未命名现代文' }) })),
        essay?.id || '',
        (nextId) => {
          selectedEssayId = nextId;
          blindRevealedAnnIds = new Set();
          activeAnnId = '';
          editingAnnId = '';
          pendingSelectionQuote = '';
          renderModernDetailView();
        },
        '切换已存现代文篇目'
      );
    } else if (isClassicalDetail && passages.length > 1) {
      titleSwitcher = buildLightweightTitleSwitcher(
        passages.map((p) => ({
          id: p.id,
          label: isMultiClassicalRecord(p) || isV3ClassicalRecord(p)
            ? formatClassicalDisplayTitle(p, '文言文精读')
            : cleanClassicalDisplayTitle(p.title),
        })),
        passage?.id || '',
        (nextId) => {
          selectedPassageId = nextId;
          activeParaIndex = -1;
          renderClassicalDetailView();
        },
        '切换已存文言文篇目'
      );
    }

    const detailStructMeta = isClassicalDetail ? inferClassicalStructureModel(passage) : null;
    const detailV3 = isClassicalDetail ? passage?.analysisV3 : null;
    const detailMultiCombo = detailV3?.genre === 'multi'
      ? String(detailV3.multiOverview?.comboType || '').trim()
      : '';
    const detailMetaBadges = isClassicalDetail
      ? (detailV3
          ? (detailV3.genre === 'multi'
              ? (detailMultiCombo && detailMultiCombo !== '其他多材'
                  ? h(
                      'div',
                      { className: 'cn-detail-meta-badges', 'data-testid': 'cn-detail-meta-badges' },
                      h('span', { className: 'cn-badge-struct', 'data-testid': 'cn-badge-struct' }, detailMultiCombo)
                    )
                  : null)
              : h(
                  'div',
                  { className: 'cn-detail-meta-badges', 'data-testid': 'cn-detail-meta-badges' },
                  h('span', { className: 'cn-badge-arg', 'data-testid': 'cn-badge-arg' }, GENRE_LABELS[detailV3.genre] || '文言精读'),
                  h(
                    'span',
                    { className: 'cn-badge-struct', 'data-testid': 'cn-badge-struct' },
                    ARG_TYPE_LABELS[detailV3.argType] || (detailV3.layout === 'graph' ? '结构网图' : '简洁链路')
                  )
                ))
          : h(
              'div',
              { className: 'cn-detail-meta-badges', 'data-testid': 'cn-detail-meta-badges' },
              h('span', { className: 'cn-badge-arg', 'data-testid': 'cn-badge-arg' }, '议论文'),
              detailStructMeta
                ? h('span', { className: 'cn-badge-struct', 'data-testid': 'cn-badge-struct' }, detailStructMeta.name || detailStructMeta.shortLabel)
                : h('span', { className: 'cn-badge-struct is-pending', 'data-testid': 'cn-badge-struct' }, '待判定结构')
            ))
      : null;

    const promptDeleteClassicalPassage = (targetPassage, { fromDetail = false } = {}) => {
      if (!targetPassage) return;
      const dispName = formatClassicalRowTitle(targetPassage, '文言文篇目');
      const linkedPtsCount = points.filter((pt) => pt.passageId === targetPassage.id).length;
      openDeleteConfirmModal({
        title: '删除这篇文言文？',
        targetName: dispName,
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
          toast(`已删除${dispName}${ptHint}（已写墓碑防回弹）`, 'ok', 3600);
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

    const promptDeleteModernEssay = (targetEssay, { fromDetail = false } = {}) => {
      if (!targetEssay) return;
      const dispName = formatDisplayTitle(targetEssay.title, { fallback: '现代文篇目' });
      const annCount = Array.isArray(targetEssay.annotations) ? targetEssay.annotations.length : 0;
      openDeleteConfirmModal({
        title: '删除这篇现代文？',
        targetName: dispName,
        message: `将移除正文与全部 ${annCount} 条细读批注，并写入云端同步墓碑（多端同步后不会回弹）。此操作不可恢复。`,
        confirmLabel: '确认删除该篇',
        onConfirm: async () => {
          const res = await deleteModernEssay(targetEssay.id, { confirmed: true });
          modernEssays = res.remaining || ensureDefaultModernEssay();
          if (selectedEssayId === targetEssay.id) {
            selectedEssayId = '';
            activeAnnId = '';
            editingAnnId = '';
            blindRevealedAnnIds = new Set();
            pendingSelectionQuote = '';
          }
          toast(`已删除现代文${dispName}（已写墓碑防回弹）`, 'ok', 3600);
          if (fromDetail) {
            modernSubView = 'library';
            renderContent();
          } else {
            preserveScroll(() => renderModernLibraryView());
          }
        },
      });
    };

    if (isModernDetail && essay) {
      topHeaderHost.appendChild(
        h(
          'header',
          { className: 'cn-editorial-head cn-detail-top-bar', 'data-testid': 'cn-editorial-head' },
          h(
            'div',
            { className: 'cn-ed-left cn-detail-left' },
            h(
              'div',
              { className: 'cn-ed-title-box' },
              h('h1', { className: 'cn-ed-title' }, titleText),
              titleSwitcher
            )
          ),
          h(
            'div',
            { className: 'cn-ed-right-row cn-detail-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-ghost btn-sm cn-del-passage-btn',
                'data-testid': 'cn-mod-detail-delete-btn',
                onClick: () => promptDeleteModernEssay(essay, { fromDetail: true }),
              },
              '删除整篇'
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-soft btn-sm',
                'data-testid': 'cn-mod-back-to-list',
                onClick: () => {
                  modernSubView = 'library';
                  selectedEssayId = '';
                  blindRevealedAnnIds = new Set();
                  activeAnnId = '';
                  editingAnnId = '';
                  pendingSelectionQuote = '';
                  renderContent();
                },
              },
              '← 返回列表'
            )
          )
        )
      );
      return;
    }

    if (isClassicalDetail && passage) {
      topHeaderHost.appendChild(
        h(
          'header',
          { className: 'cn-editorial-head cn-detail-top-bar', 'data-testid': 'cn-editorial-head' },
          h(
            'div',
            { className: 'cn-ed-left cn-detail-left' },
            h(
              'div',
              { className: 'cn-ed-title-box' },
              h('h1', { className: 'cn-ed-title' }, titleText),
              titleSwitcher,
              detailMetaBadges
            )
          ),
          h(
            'div',
            { className: 'cn-ed-right-row cn-detail-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-ghost btn-sm cn-del-passage-btn',
                'data-testid': 'cn-detail-delete-passage',
                onClick: () => promptDeleteClassicalPassage(passage, { fromDetail: true }),
              },
              '删除该篇'
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-soft btn-sm',
                'data-testid': 'cn-back-to-library',
                onClick: () => {
                  classicalSubView = 'library';
                  linkedReadingIds = [];
                  renderContent();
                },
              },
              '退出精读'
            )
          )
        )
      );
      return;
    }

    let deleteCurrentBtn = null;
    // 现代文详情已在独立 header 分支中提供「删除整篇」；此处仅保留非详情场景的兜底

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

    const leftBack = h(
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
                  modernSubView = 'library';
                  selectedEssayId = '';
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

  /* ==================== 3A-0. 文言工作台并列子页签（精读台 | 词句卡 | 不熟标记汇总） ==================== */
  function buildClassicalSubNav() {
    const bmCount = aggregateBookmarks(loadClassicalBookmarks()).total;
    const vocabCount = points.length;
    const cur = classicalSubView === 'bookmarks' ? 'bookmarks' : classicalSubView === 'vocab' ? 'vocab' : 'study';
    return h(
      'nav',
      { className: 'v3-classical-subnav', role: 'tablist', 'aria-label': '文言精读台栏目', 'data-testid': 'v3-classical-subnav' },
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          className: `v3-subnav-btn${cur === 'study' ? ' is-on' : ''}`,
          'aria-selected': String(cur === 'study'),
          'data-testid': 'cn-subtab-study',
          onClick: () => {
            classicalSubView = 'library';
            renderContent();
          },
        },
        '精读台',
        h('span', { className: 'v3-subnav-cnt' }, String(passages.length))
      ),
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          className: `v3-subnav-btn${cur === 'vocab' ? ' is-on' : ''}`,
          'aria-selected': String(cur === 'vocab'),
          'data-testid': 'cn-subtab-vocab',
          onClick: () => {
            classicalSubView = 'vocab';
            renderContent();
          },
        },
        '词句卡',
        vocabCount > 0 ? h('span', { className: 'v3-subnav-cnt' }, String(vocabCount)) : null
      ),
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          className: `v3-subnav-btn${cur === 'bookmarks' ? ' is-on' : ''}`,
          'aria-selected': String(cur === 'bookmarks'),
          'data-testid': 'cn-subtab-bookmarks',
          onClick: () => {
            classicalSubView = 'bookmarks';
            renderContent();
          },
        },
        '★ 不熟标记汇总',
        bmCount > 0 ? h('span', { className: 'v3-subnav-cnt is-warm' }, String(bmCount)) : null
      )
    );
  }

  async function renderClassicalBookmarksPage() {
    clear(content);
    clear(exercisesHost);
    clear(stickyBarHost);
    await loadClassicalData();
    renderStudyTopHeader();
    content.appendChild(buildClassicalSubNav());
    const host = h('div');
    content.appendChild(host);
    renderClassicalBookmarksView({
      container: host,
      passages,
      onJumpToPassage: (pid) => {
        if (!pid) return;
        selectedPassageId = pid;
        layer = 'classical';
        classicalSubView = 'detail';
        renderContent();
      },
    });
  }

  async function renderClassicalVocabPage() {
    clear(content);
    clear(exercisesHost);
    clear(stickyBarHost);
    await loadClassicalData();
    renderStudyTopHeader();
    content.appendChild(buildClassicalSubNav());
    const host = h('div');
    content.appendChild(host);
    renderClassicalVocabCardsView({
      container: host,
      points,
      onStartDrill: (list, practiceOnly) => openBlindModal(list, { practiceOnly }),
    });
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
        displayTitle: formatClassicalRowTitle(p, '未命名篇目'),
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
        `已收录 ${enriched.length} 篇 · 点击任一篇目进入原文联动与结构网图精读`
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
                    (() => {
                      if (p.analysisV3) {
                        if (p.analysisV3.genre === 'multi') {
                          const combo = String(p.analysisV3.multiOverview?.comboType || '').trim();
                          return combo && combo !== '其他多材'
                            ? h('span', { className: 'qc-meta-pill is-green' }, combo)
                            : null;
                        }
                        return h(
                          'span',
                          { className: 'qc-meta-pill is-green' },
                          GENRE_LABELS[p.analysisV3.genre] || '文言'
                        );
                      }
                      return h('span', { className: 'qc-meta-pill is-green' }, model?.shortLabel || '待归类');
                    })(),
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
                          targetName: displayTitle,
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
                            toast(`已删除${displayTitle}${ptHint}（已写墓碑防回弹）`, 'ok', 3600);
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

    content.appendChild(buildClassicalSubNav());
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
        displayTitle: formatClassicalRowTitle(p, '未命名篇目'),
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
                  h('th', { className: 'cn-cmp-dim-col', rowSpan: 2 }, '行文骨架维度'),
                  ...matrix.profiles.map((pf) =>
                    h('th', { className: 'cn-compare-th-title', 'data-testid': 'cn-compare-th-title' },
                      pf.title,
                      pf.author && pf.author.length <= 6 && !pf.title.includes(pf.author)
                        ? h('span', { className: 'cn-compare-th-author' }, ` · ${pf.author}`)
                        : null
                    )
                  )
                ),
                h(
                  'tr',
                  { className: 'cn-compare-th-subrow' },
                  ...matrix.profiles.map((pf) =>
                    h('th', { className: 'cn-compare-th-sub', 'data-testid': 'cn-compare-th-sub' }, pf.structureShort || pf.stageTags?.[0] || '—')
                  )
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
                    ...r.cells.map((c) =>
                      h(
                        'td',
                        { className: 'cn-compare-cell', 'data-testid': 'cn-compare-cell' },
                        h(
                          'ul',
                          { className: 'compare-bullet-list' },
                          ...c.points.map((pt) => {
                            // 冒号前的小标题（核心句/展开N/归结警示等）加粗
                            const m = /^([^：:]{1,12}?)[：:]/.exec(pt);
                            if (m) {
                              const prefix = m[1];
                              const rest = pt.slice(m[0].length);
                              return h('li', null, h('strong', { className: 'compare-point-prefix' }, `${prefix}：`), rest);
                            }
                            return h('li', null, pt);
                          })
                        )
                      )
                    )
                  )
                )
              )
            )
          )
        )
      );
    }
  }

  /* ==================== 3B. 文言文单篇精读页（V2.2 单一联动结构网图屏 · 左右 50% / 50%） ==================== */
  async function renderClassicalDetailView() {
    clear(content);
    clear(exercisesHost);
    clear(stickyBarHost);
    await loadClassicalData();
    if (!selectedPassageId && passages.length) selectedPassageId = passages[0].id;

    const passage = currentPassage();
    if (!passage) {
      classicalSubView = 'library';
      return renderClassicalLibraryView();
    }

    const pts = currentPoints(passage.id);
    const parsedDoc = parseClassicalStudyDocument(passage.rawText || '', pts);
    const customLayers = layerCutsMap[passage.id] || null;
    // 严格锁定录入处落盘的物理分段数组（禁止入库后二次重切导致段号错位）
    const lockedPhysical = Array.isArray(passage.physicalParagraphs) && passage.physicalParagraphs.length
      ? passage.physicalParagraphs.map((s) => String(s || '').trim()).filter(Boolean)
      : null;
    const renderBlocks = lockedPhysical && !customLayers
      ? lockedPhysical.map((text, idx) => ({ kind: 'layer', layerIndex: idx, text, autoSplit: false }))
      : buildLayeredClassicalBlocks(parsedDoc, customLayers);
    const proseLayers = renderBlocks.filter((b) => b.kind === 'layer');
    // 多材料段落编号：材料二严格从「第 1 段」重新起算（不再接着材料一数成第 5 段）
    const paraNoMap = computeClassicalParagraphNumbers(renderBlocks);
    const paraNoOf = (layerIdx) => paraNoMap.get(layerIdx) || (layerIdx + 1);
    const structureMeta = inferClassicalStructureModel(passage);
    const flow = buildClassicalArgumentFlow(passage, proseLayers, layerAnalysesMap);
    const thesisQuote = String(passage?.thesisQuote || passage?.thesisObj?.quote || '').trim();

    // 文言文精读室已瘦身为纯净阅读与结构网图联动页，所有 AI / 免 API 分析前置到录入处一步解决
    renderStudyTopHeader();

    // V3 精简版结构呈现路由（保留历史旧 5 类议论文无迁移走下方 V2.2 原有路径）
    if (passage.analysisV3 && typeof passage.analysisV3 === 'object') {
      const v3Host = h('div', { className: 'v3-detail-host', 'data-testid': 'v3-detail-host' });
      content.appendChild(v3Host);
      renderClassicalV3DetailBody({
        passage,
        analysisV3: passage.analysisV3,
        container: v3Host,
        onOpenBookmarks: () => {
          classicalSubView = 'bookmarks';
          renderContent();
        },
      });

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

      const pendingPtsV3 = pts.filter((p) => !p.day0Done);
      const enrolledPtsV3 = pts.filter((p) => p.day0Done);
      const isAllEnrolledV3 = pts.length > 0 && pendingPtsV3.length === 0;
      stickyBarHost.appendChild(
        h(
          'div',
          { className: 'cn-sticky-bar', 'data-testid': 'cn-sticky-bar' },
          h(
            'div',
            { className: 'cn-sticky-meta' },
            h('strong', null, isAllEnrolledV3 ? `本篇 ${enrolledPtsV3.length} 个词句考点已排入 4 轮记忆轨` : `本篇收录 ${pts.length} 个词句考点`),
            h('span', { className: 'cn-sticky-sub' }, '实词/活用/句式归属词句卡与次日 4 轮复习，不混入结构精读')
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
                  if (pendingPtsV3.length) openBlindModal(pendingPtsV3, { practiceOnly: false });
                  else if (pts.length) openBlindModal(pts, { practiceOnly: true });
                  else toast('本篇暂未收录词句考点，请在录入处使用「AI 抽核心实词」收录词句卡', 'info', 3600);
                },
              },
              '当天快刷'
            ),
            isAllEnrolledV3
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
                        toast('本篇尚无真实收录的词句考点，请先在录入处通过「AI 抽核心实词」收录词句卡', 'info', 3600);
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
      return;
    }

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
                  activeParaIndex = -1;
                  renderClassicalDetailView();
                },
              },
              cleanClassicalDisplayTitle(lp.title)
            );
          })
        )
      );
    }

    // 双向点击联动状态同步（零重绘、严禁跳回页顶）
    const triggerFlashEl = (el) => {
      if (!el?.classList) return;
      el.classList.remove('is-flash-focus');
      void el.offsetWidth;
      el.classList.add('is-flash-focus');
      setTimeout(() => el.classList?.remove('is-flash-focus'), 900);
    };

    const syncLinkedSelectionDom = () => {
      const paraBlocks = content.querySelectorAll('[data-testid="cn-para-block"]');
      paraBlocks.forEach((blkEl) => {
        const pNo = Number(blkEl.dataset.paraIndex);
        const on = activeParaIndex > 0 && pNo === activeParaIndex;
        blkEl.classList.toggle('is-selected', on);
        // 段落内所有标注原文文字跟随选中态亮起（右侧网图节点点击联动）
        blkEl.querySelectorAll?.('[data-testid="cn-hl-span"]').forEach((hlEl) => {
          hlEl.classList.toggle('is-active', on);
        });
      });
      const graphNodes = content.querySelectorAll('[data-testid="cn-graph-node"], [data-testid="cn-dag-node"]');
      graphNodes.forEach((ndEl) => {
        const pNo = Number(ndEl.dataset.paraIndex || (Number(ndEl.dataset.layerIdx) + 1));
        ndEl.classList.toggle('is-active', activeParaIndex > 0 && pNo === activeParaIndex);
      });
    };

    const selectParagraph = (paraNo, { scrollProse = false, scrollGraph = false } = {}) => {
      const targetNo = Number(paraNo);
      if (!Number.isFinite(targetNo) || targetNo < 1) return;
      activeParaIndex = targetNo;
      syncLinkedSelectionDom();
      if (scrollProse) {
        const pEl = content.querySelector(`[data-testid="cn-para-block"][data-para-index="${targetNo}"]`);
        if (pEl?.scrollIntoView) pEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        triggerFlashEl(pEl);
      }
      if (scrollGraph) {
        const gEl =
          content.querySelector(`[data-testid="cn-graph-node"][data-para-index="${targetNo}"]`) ||
          content.querySelector(`[data-testid="cn-dag-node"][data-layer-idx="${targetNo - 1}"]`);
        if (gEl?.scrollIntoView) gEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        triggerFlashEl(gEl);
      }
    };

    // 查找某段的高亮标注列表：优先 V2.2 passage.paragraphs，向下兼容旧 V2.1 passage.layers
    const rawParasV22 = Array.isArray(passage?.paragraphs) ? passage.paragraphs : [];
    const rawLayersLegacy = Array.isArray(passage?.layers) ? passage.layers : [];
    const resolveHighlightsForPara = (paraNo, lIdx) => {
      const hitV22 = rawParasV22.find((p) => Number(p.paraIndex) === paraNo) || rawParasV22[lIdx] || null;
      if (hitV22 && Array.isArray(hitV22.highlights) && hitV22.highlights.length) {
        return hitV22.highlights;
      }
      const hitLegacy = rawLayersLegacy[lIdx] || null;
      if (hitLegacy) {
        if (Array.isArray(hitLegacy.highlights) && hitLegacy.highlights.length) return hitLegacy.highlights;
        if (Array.isArray(hitLegacy.sentences) && hitLegacy.sentences.length) return hitLegacy.sentences;
      }
      return [];
    };

    // ==================== 左栏：原文联动精读（50% 宽） ====================
    const legendBar = h(
      'div',
      { className: 'cn-hl-legend', 'data-testid': 'cn-hl-legend' },
      h('span', { className: 'cn-hl-legend-item' }, h('i', { className: 'cn-hl-dot is-green' }), '总/分论点'),
      h('span', { className: 'cn-hl-legend-item' }, h('i', { className: 'cn-hl-dot is-amber' }), '论据'),
      h('span', { className: 'cn-hl-legend-item' }, h('i', { className: 'cn-hl-dot is-purple' }), '论证方法'),
      h('span', { className: 'cn-hl-legend-item' }, h('i', { className: 'cn-hl-dot is-blue' }), '逻辑词')
    );

    const proseBody = h('div', { className: 'cn-prose-list', 'data-testid': 'cn-prose-list' });
    for (const blk of renderBlocks) {
      if (blk.kind === 'banner') {
        proseBody.appendChild(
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
      const paraNo = paraNoOf(lIdx);
      const paraHighlights = resolveHighlightsForPara(paraNo, lIdx);
      const hlTokens = matchHighlightSpans(blk.text, paraHighlights, { thesisQuote });

      proseBody.appendChild(
        h(
          'article',
          {
            className: `cn-kg-para-block${activeParaIndex === paraNo ? ' is-selected' : ''}`,
            'data-testid': 'cn-para-block',
            dataset: { paraIndex: String(paraNo), layerIdx: String(lIdx) },
            onClick: () => selectParagraph(paraNo, { scrollGraph: true }),
          },
          h('div', { className: 'cn-para-num', 'data-testid': 'cn-para-num' }, `第${paraNo}段`),
          h(
            'p',
            { className: 'cn-text-flow cn-kg-para-text' },
            ...hlTokens.map((tok, tIdx) => {
              if (tok.kind !== 'highlight') return tok.text;
              const hl = tok.highlight;
              const colorCls = hl.colorClass || 'green';
              const badgeText = String(hl.badge || hl.tag || '').trim();
              const colorGroup = colorCls === 'purple' ? 'purple' : colorCls === 'amber' ? 'amber' : colorCls === 'blue' ? 'blue' : 'green';
              return h(
                'span',
                {
                  className: `cn-hl-span classical-anno-unit cn-hl-${colorCls}`,
                  'data-testid': 'cn-hl-span',
                  dataset: {
                    category: hl.category || 'thesis',
                    color: colorCls,
                    colorGroup,
                    paraIndex: String(paraNo),
                    hlIdx: String(tIdx),
                  },
                  onClick: (e) => {
                    e.stopPropagation();
                    selectParagraph(paraNo, { scrollGraph: true });
                  },
                },
                h('span', { className: 'classical-anno-text' }, tok.text),
                badgeText
                  ? h('span', { className: `cn-hl-badge classical-anno-badge cn-hl-${colorCls}`, 'data-testid': 'cn-hl-badge' }, badgeText)
                  : null
              );
            })
          )
        )
      );
    }

    if (parsedDoc.footnotes.length) {
      proseBody.appendChild(
        h('div', { className: 'cn-footnotes-box', 'data-testid': 'cn-footnotes' }, ...parsedDoc.footnotes.map((fn) => h('div', { className: 'cn-footnote-line' }, fn)))
      );
    }

    const leftPane = h(
      'section',
      { className: 'cn-kg-pane cn-prose-pane', 'data-testid': 'cn-prose-pane' },
      h(
        'header',
        { className: 'cn-kg-pane-head' },
        h('h2', { className: 'cn-kg-pane-title' }, '原文联动精读'),
        legendBar
      ),
      proseBody
    );

    // ==================== 右栏：全篇结构网图（50% 宽） ====================
    let graphBody;
    if (flow.hasKnowledgeGraph && flow.knowledgeGraphHtml) {
      graphBody = h('div', {
        className: 'cn-kg-graph-host',
        'data-testid': 'cn-kg-graph-host',
        html: flow.knowledgeGraphHtml,
        onClick: (e) => {
          const nodeEl = e.target?.closest?.('[data-testid="cn-graph-node"]');
          if (!nodeEl) return;
          const pNo = Number(nodeEl.dataset.paraIndex);
          if (Number.isFinite(pNo) && pNo >= 1) {
            selectParagraph(pNo, { scrollProse: true });
          }
        },
      });
    } else if (flow.hasGraph && flow.graphSvg) {
      // 向后兼容旧 V2.0 存档（仅存 argumentGraph）
      graphBody = h(
        'div',
        { className: 'cn-dag-legacy-wrap' },
        h('div', {
          className: 'cn-dag-wrap',
          'data-testid': 'cn-dag-wrap',
          html: flow.graphSvg,
          onClick: (e) => {
            const nodeEl = e.target?.closest?.('[data-testid="cn-dag-node"]');
            if (!nodeEl) return;
            const lIdx = Number(nodeEl.dataset.layerIdx);
            if (Number.isFinite(lIdx)) selectParagraph(paraNoOf(lIdx), { scrollProse: true });
          },
        }),
        h(
          'div',
          { className: 'cn-dag-legend' },
          h('span', { className: 'muted', style: { fontSize: '11.5px' } }, '点击节点可定位左文对应段落 · 语义边：'),
          ...CLASSICAL_GRAPH_RELATIONS.map((rel) => h('span', { className: 'cn-dag-rel-tag' }, rel))
        )
      );
    } else {
      graphBody = h(
        'div',
        { className: 'card empty-card cn-kg-empty', 'data-testid': 'cn-graph-empty-state' },
        h('h3', { style: { marginBottom: '6px', fontSize: '15px' } }, '暂未生成全篇结构网图'),
        h(
          'p',
          { className: 'muted', style: { fontSize: '13px', lineHeight: 1.7 } },
          '系统坚持宁缺毋滥，绝不按段序硬编假结构。本页为纯净阅读与结构网图联动页，请在「录入篇目」处完成「AI 结构分析」或结构网图 JSON 回填后再入库查看。'
        )
      );
    }

    const rightPane = h(
      'section',
      { className: 'cn-kg-pane cn-graph-pane', 'data-testid': 'cn-graph-pane' },
      h(
        'header',
        { className: 'cn-kg-pane-head' },
        h(
          'div',
          { className: 'row', style: { gap: '8px', alignItems: 'center' } },
          h('h2', { className: 'cn-kg-pane-title' }, '全篇结构网图'),
          structureMeta ? h('span', { className: 'cn-kg-struct-pill' }, structureMeta.name || structureMeta.shortLabel) : null
        ),
        h('span', { className: 'muted', style: { fontSize: '12px' } }, '点击节点与左侧段落双向联动')
      ),
      graphBody
    );

    content.appendChild(h('div', { className: 'cn-kg-split', 'data-testid': 'cn-kg-split' }, leftPane, rightPane));
    syncLinkedSelectionDom();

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

    // 底部吸底操作栏（字词考点快刷与 4 轮记忆轨，与结构精读分离）
    const pendingPts = pts.filter((p) => !p.day0Done);
    const enrolledPts = pts.filter((p) => p.day0Done);
    const isAllEnrolled = pts.length > 0 && pendingPts.length === 0;
    void saveWhiteZoneSelection;

    stickyBarHost.appendChild(
      h(
        'div',
        { className: 'cn-sticky-bar', 'data-testid': 'cn-sticky-bar' },
        h(
          'div',
          { className: 'cn-sticky-meta' },
          h('strong', null, isAllEnrolled ? `本篇 ${enrolledPts.length} 个词句考点已排入 4 轮记忆轨` : `本篇收录 ${pts.length} 个词句考点`),
          h('span', { className: 'cn-sticky-sub' }, '实词/活用/句式归属词句卡与次日 4 轮复习，不混入结构精读')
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
                else toast('本篇暂未收录词句考点，请在录入处使用「AI 抽核心实词」收录词句卡', 'info', 3600);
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
                      toast('本篇尚无真实收录的词句考点，请先在录入处通过「AI 抽核心实词」收录词句卡', 'info', 3600);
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
            modernEssays = upsertModernEssay(created).list;
            selectedEssayId = created.id;
            modernSubView = 'detail';
            close();
            toast(`已载入《${created.title}》（${created.paragraphs.length} 段）`, 'ok');
            renderModernDetailView();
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

  /**
   * 现代文精读 · 目录列表视图（两级结构第一级）。
   * 每篇仅展示干净的篇目标题、作者/出处/母题等精简摘要，以及「进入精读 →」与「删除」操作；
   * 点击篇目标题或「进入精读 →」才进入完整精读室。
   */
  function renderModernLibraryView() {
    clear(content);
    clear(exercisesHost);
    clear(stickyBarHost);
    modernEssays = ensureDefaultModernEssay();
    modernSubView = 'library';
    renderStudyTopHeader();

    if (!modernEssays.length) {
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

    const actionBar = h(
      'div',
      { className: 'cn-entry-toolbar row-between', 'data-testid': 'cn-mod-action-bar' },
      h('span', { className: 'muted', style: { fontSize: '12.5px' } }, `已收录 ${modernEssays.length} 篇 · 点击任一篇目进入全文精读与反常批注`)
    );

    const openDetail = (essayId) => {
      selectedEssayId = essayId;
      modernSubView = 'detail';
      blindRevealedAnnIds = new Set();
      activeAnnId = '';
      editingAnnId = '';
      pendingSelectionQuote = '';
      renderContent();
    };

    const listHost = h('div', { className: 'cn-lib-groups stack', 'data-testid': 'cn-mod-library-list' });
    listHost.appendChild(
      h(
        'section',
        { className: 'card cn-lib-group-card' },
        h(
          'div',
          { className: 'cn-lib-rows' },
          ...modernEssays.map((item) => {
            const annCnt = Array.isArray(item.annotations) ? item.annotations.length : 0;
            const themeName = item.theme?.name || '';
            const sourceText = String(item.source || '').trim();
            return h(
              'article',
              { className: 'cn-lib-row', 'data-testid': 'cn-mod-essay-row' },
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
                      className: 'cn-lib-title-btn cn-mod-lib-title',
                      'data-testid': 'cn-mod-lib-title',
                      onClick: () => openDetail(item.id),
                    },
                    formatDisplayTitle(item.title, { fallback: '未命名现代文' })
                  ),
                  themeName ? h('span', { className: 'qc-meta-pill is-green' }, themeName) : null
                ),
                h(
                  'div',
                  { className: 'cn-lib-row-meta' },
                  [
                    sourceText ? `出处：${sourceText}` : '',
                    `正文 ${Array.isArray(item.paragraphs) ? item.paragraphs.length : 0} 段`,
                    annCnt ? `${annCnt} 条细读卡` : '暂无细读卡',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                )
              ),
              h(
                'div',
                { className: 'cn-lib-row-actions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-outline btn-sm',
                    'data-testid': 'cn-mod-open-detail',
                    onClick: () => openDetail(item.id),
                  },
                  '进入精读 →'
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
                      const dispName = formatDisplayTitle(item.title, { fallback: '现代文篇目' });
                      const delAnnCnt = Array.isArray(item.annotations) ? item.annotations.length : 0;
                      openDeleteConfirmModal({
                        title: '删除这篇现代文？',
                        targetName: dispName,
                        message: `将移除正文与全部 ${delAnnCnt} 条细读批注，并写入云端同步墓碑（多端同步后不会回弹）。此操作不可恢复。`,
                        confirmLabel: '确认删除该篇',
                        onConfirm: async () => {
                          const res = await deleteModernEssay(item.id, { confirmed: true });
                          modernEssays = res.remaining || ensureDefaultModernEssay();
                          if (selectedEssayId === item.id) {
                            selectedEssayId = '';
                            activeAnnId = '';
                            editingAnnId = '';
                            blindRevealedAnnIds = new Set();
                            pendingSelectionQuote = '';
                          }
                          toast(`已删除现代文${dispName}（已写墓碑防回弹）`, 'ok', 3600);
                          preserveScroll(() => renderModernLibraryView());
                        },
                      });
                    },
                  },
                  '删除'
                )
              )
            );
          })
        )
      )
    );

    content.appendChild(buildClassicalSubNav());
    content.appendChild(actionBar);
    content.appendChild(listHost);
  }

  function renderModernDetailView() {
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
      // 现代文无选中篇目：回退到目录列表
      modernSubView = 'library';
      renderModernLibraryView();
      return;
    }

    const saveEssayAndRender = (nextEssay) => {
      modernEssays = upsertModernEssay({ ...nextEssay, updatedAt: Date.now() }).list;
      renderModernDetailView();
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
        h('button', { type: 'button', role: 'tab', className: `cn-mode-btn${!modernBlindMode ? ' is-on' : ''}`, 'aria-selected': String(!modernBlindMode), onClick: () => { modernBlindMode = false; blindRevealedAnnIds = new Set(); activeAnnId = ''; renderModernDetailView(); } }, '全显注解'),
        h('button', { type: 'button', role: 'tab', className: `cn-mode-btn${modernBlindMode ? ' is-on' : ''}`, 'aria-selected': String(modernBlindMode), onClick: () => { modernBlindMode = true; blindRevealedAnnIds = new Set(); activeAnnId = ''; editingAnnId = ''; renderModernDetailView(); } }, '盲读找句')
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
            h('button', { type: 'button', className: 'btn btn-soft btn-sm', onClick: () => addAnnotationFromSelection(pendingSelectionQuote, 'gem') }, '+ 记为细读批注'),
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { pendingSelectionQuote = ''; renderSelActionBar(); } }, '取消')
          )
        )
      );
    };
    renderSelActionBar();

    // 左栏渲染现代文原文前，先剥离尾部配套习题（覆盖已入库旧篇目，无需删掉重录）
    const modernBodyText = stripModernReadingQuestions(String(essay.rawText || ''));
    const paragraphs = Array.isArray(essay.paragraphs) && essay.paragraphs.length
      ? essay.paragraphs.map((p) => String(p || '')).filter(Boolean)
      : modernBodyText.split(/\n+/).map((s) => s.trim()).filter(Boolean);

    // 若 paragraphs 来自旧数据且末段仍夹带题干/选项，逐段再过一遍清洗兜底
    if (paragraphs.length) {
      const cleanedJoined = stripModernReadingQuestions(paragraphs.join('\n\n'));
      const cleanedParas = cleanedJoined.split(/\n+/).map((s) => s.trim()).filter(Boolean);
      if (cleanedParas.length && cleanedParas.length !== paragraphs.length) {
        paragraphs.length = 0;
        paragraphs.push(...cleanedParas);
      }
    }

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
              renderModernDetailView();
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
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { editingAnnId = ''; renderModernDetailView(); } }, '取消'),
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
              renderModernDetailView();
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
                      renderModernDetailView();
                    },
                  },
                  '重新遮盖'
                )
              : null,
            h('button', { type: 'button', className: 'cn-mini-action', onClick: (e) => { e.stopPropagation(); editingAnnId = isEdit ? '' : ann.id; renderModernDetailView(); } }, isEdit ? '收起' : '编辑'),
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
                    preserveScroll(() => renderModernDetailView());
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
                      renderModernDetailView();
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
                    renderModernDetailView();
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
                    renderModernDetailView();
                  },
                },
                '全部遮盖'
              )
            )
          : h('span', { className: 'muted', style: { fontSize: '12px' } }, '左侧先盲读划句，再对照 AI 复盘')
      ),
      ...hasAnnotations
        ? (essay.annotations || []).map((ann) => buildModernAnnCard(ann))
        : [h('div', { className: 'cn-mod-empty' }, h('p', null, '暂未标注语言反常细读句。建议先在左侧原文独立拖选划句，再点上方「AI 筛选 / 免 API 精读助手」对照核验。'))]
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

    // 现代文篇目列表已独立为两级结构第一级（renderModernLibraryView），详情页不再内嵌列表条
    content.appendChild(modTopBar);
    content.appendChild(themeEmotionBanner);
    content.appendChild(coverageBar);
    content.appendChild(h('div', { className: 'cn-mod-grid', 'data-testid': 'cn-mod-grid' }, leftProsePane, rightNotesPane));
    content.appendChild(faultsPanel);
  }

  async function renderContent() {
    if (disposed) return;
    try {
      if (layer === 'modern') {
        if (modernSubView === 'detail') renderModernDetailView();
        else renderModernLibraryView();
      } else if (layer === 'compare') {
        await renderClassicalCompareView();
      } else if (classicalSubView === 'bookmarks') {
        await renderClassicalBookmarksPage();
      } else if (classicalSubView === 'vocab') {
        await renderClassicalVocabPage();
      } else if (classicalSubView === 'detail') {
        await renderClassicalDetailView();
      } else {
        await renderClassicalLibraryView();
      }
    } catch (err) {
      // 进入精读/列表渲染异常时给出明确提示而非静默白屏
      console.error('[study-room render]', err);
      toast(`精读室渲染出错：${err?.message || err}`, 'err', 5000);
    }
  }

  let liveRefreshTimer = null;
  const scheduleRoomRefresh = () => {
    if (disposed || quiz || editingAnnId) return;
    if (liveRefreshTimer) clearTimeout(liveRefreshTimer);
    liveRefreshTimer = setTimeout(() => {
      liveRefreshTimer = null;
      if (disposed || quiz || editingAnnId) return;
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
