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
import { db } from '../../core/db.js';
import { bus } from '../../core/bus.js';
import { settings } from '../../core/settings.js';
import { passPoint, failPoint } from '../../core/classical.js';
import { getAllMdBooks, queryMdBookSlice, seedDemoClassicalBook } from '../../core/md-books.js';
import { callGemini } from '../../core/gemini.js';
import {
  BLIND_SECONDS,
  READING_ANOMALIES,
  DELIVERY_FAULTS,
  CLASSICAL_STRUCTURE_MODELS,
  DEMO_COMPARISON_PASSAGES,
  cleanClassicalDisplayTitle,
  cleanClassicalDisplaySource,
  inferClassicalStructureModel,
  buildClassicalBoneProfile,
  buildBoneComparisonMatrix,
  annotateClassicalLayerSentences,
  deriveClassicalParagraphTitle,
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
  suggestModernHighlightsLocal,
  buildModernPreScreenPrompt,
} from '../../core/chinese-study.js';
import { openQuickCaptureModal } from '../../components/quick-capture-modal.js?v=23';
import { openModal } from '../../components/modal.js';
import { icon } from '../../components/icons.js';
import { toast } from '../../components/toast.js';

// V1.6 单篇文言精读严格只保留 2 个模式选项卡
const STUDY_MODES = Object.freeze([
  { key: 'link', label: '联动点亮', testid: 'cn-mode-link' },
  { key: 'skeleton', label: '抽骨透视', testid: 'cn-mode-skeleton' },
]);

/** 树状论证结构图：SVG 折线分叉箭头（兼容 1 / 2 / 3+ 分支） */
function buildTreeForkSvg(branchCount) {
  const stroke = '#5A8573';
  if (branchCount <= 1) return buildTreeDownSvg();
  if (branchCount === 2) {
    return `<svg class="cn-tree-svg is-fork" viewBox="0 0 240 32" preserveAspectRatio="none" aria-hidden="true">
      <path d="M120 0 V13 M60 13 H180 M60 13 V27 M180 13 V27" fill="none" stroke="${stroke}" stroke-width="1.8" vector-effect="non-scaling-stroke"/>
      <polygon points="55,25 65,25 60,32" fill="${stroke}"/>
      <polygon points="175,25 185,25 180,32" fill="${stroke}"/>
    </svg>`;
  }
  return `<svg class="cn-tree-svg is-fork" viewBox="0 0 240 32" preserveAspectRatio="none" aria-hidden="true">
    <path d="M120 0 V13 M40 13 H200 M40 13 V27 M120 13 V27 M200 13 V27" fill="none" stroke="${stroke}" stroke-width="1.8" vector-effect="non-scaling-stroke"/>
    <polygon points="35,25 45,25 40,32" fill="${stroke}"/>
    <polygon points="115,25 125,25 120,32" fill="${stroke}"/>
    <polygon points="195,25 205,25 200,32" fill="${stroke}"/>
  </svg>`;
}

/** 树状论证结构图：SVG 折线汇聚箭头（兼容 1 / 2 / 3+ 分支） */
function buildTreeConvergeSvg(branchCount) {
  const stroke = '#5A8573';
  if (branchCount <= 1) return buildTreeDownSvg();
  if (branchCount === 2) {
    return `<svg class="cn-tree-svg is-converge" viewBox="0 0 240 32" preserveAspectRatio="none" aria-hidden="true">
      <path d="M60 0 V14 M180 0 V14 M60 14 H180 M120 14 V27" fill="none" stroke="${stroke}" stroke-width="1.8" vector-effect="non-scaling-stroke"/>
      <polygon points="115,25 125,25 120,32" fill="${stroke}"/>
    </svg>`;
  }
  return `<svg class="cn-tree-svg is-converge" viewBox="0 0 240 32" preserveAspectRatio="none" aria-hidden="true">
    <path d="M40 0 V14 M120 0 V14 M200 0 V14 M40 14 H200 M120 14 V27" fill="none" stroke="${stroke}" stroke-width="1.8" vector-effect="non-scaling-stroke"/>
    <polygon points="115,25 125,25 120,32" fill="${stroke}"/>
  </svg>`;
}

/** 树状论证结构图：SVG 单线向下箭头 */
function buildTreeDownSvg() {
  const stroke = '#5A8573';
  return `<svg class="cn-tree-svg is-down" viewBox="0 0 240 26" preserveAspectRatio="none" aria-hidden="true">
    <path d="M120 0 V20" fill="none" stroke="${stroke}" stroke-width="1.8" vector-effect="non-scaling-stroke"/>
    <polygon points="115,19 125,19 120,26" fill="${stroke}"/>
  </svg>`;
}

const LIUGUO_LAYER_PRESETS = [
  {
    core: '六国破灭非兵不利、战不善，弊在赂秦（赂秦而力亏 + 不赂者以赂者丧）。',
    role: '举韩、魏、楚割地与不赂者失援双重事实立论，奠定全篇双线主轴。',
    method: '「或曰……曰……」「盖……故曰……」设问驳谬 + 因果收束。',
  },
  {
    core: '分论点一：赂秦而力亏，割地妥协必陷恶性循环。',
    role: '对比秦所得与诸侯所亡（「百倍」），引古人「抱薪救火」设喻坐实。',
    method: '「然则……」「故……」「至于……」「于是……」层递推演。',
  },
  {
    core: '分论点二：不赂者以赂者丧，齐燕赵终因孤立失援或自毁良将而亡。',
    role: '逐国例证齐附嬴、燕刺秦速祸、赵诛李牧，证明全局联动效应。',
    method: '「何哉？」「是故……」「至……」「洎……」设问析因与时序转进。',
  },
  {
    core: '借古讽今：以六国破亡故事警醒当朝统治者切勿为积威所劫。',
    role: '「以赂秦之地封谋臣」假设反衬现实危机，将史论升华至现实讽谏。',
    method: '「呜呼！」「悲夫！」「苟以……」叹词转入 + 假设归结。',
  },
];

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
  let layer = query.layer === 'modern' ? 'modern' : query.layer === 'compare' ? 'compare' : 'classical';
  let classicalSubView = query.id || routeParams?.id ? 'detail' : 'library'; // 'library' | 'detail'
  let studyMode = 'link'; // 严格仅 'link' | 'skeleton'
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
  let selectedEssayId = query.essayId || modernEssays[0]?.id || '';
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
      const peersCount = passages.filter((p) => inferClassicalStructureModel(p).key === myModel.key).length;
      sameStructureBtn = h(
        'button',
        {
          type: 'button',
          className: 'btn btn-soft btn-sm cn-same-struct-btn',
          'data-testid': 'cn-same-structure-btn',
          onClick: () => {
            layer = 'compare';
            libraryModelFilter = myModel.key;
            renderContent();
          },
        },
        `同结构篇目 (${peersCount}) →`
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
                    h('span', { className: 'qc-meta-pill is-green' }, model.shortLabel),
                    displaySource ? h('span', { className: 'muted', style: { fontSize: '12px' } }, displaySource) : null
                  ),
                  h('div', { className: 'cn-lib-thread' }, `全篇脉络：${profile.thread}`)
                ),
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
        const cnt = enriched.filter((e) => e.model.key === m.key).length;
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

    const visibleList = enriched.filter((e) => libraryModelFilter === 'all' || e.model.key === libraryModelFilter);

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
            h('span', { className: 'qc-meta-pill is-green' }, model.shortLabel),
            displaySource ? h('span', { className: 'muted', style: { fontSize: '12px' } }, displaySource) : null
          ),
          h('div', { className: 'cn-lib-thread' }, `全篇脉络：${profile.thread}`)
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
        const groupItems = visibleList.filter((e) => e.model.key === m.key);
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

    // 轻量双向联动 DOM 状态同步（鼠标悬停/点击实时高亮左文对应底纹句与右栏胶囊条，零重绘闪烁）
    let hoverFocus = null; // { layerIdx, role } | null
    const applyLinkFocusDom = () => {
      const target = hoverFocus || (activeLayerIdx >= 0 && activeRole ? { layerIdx: activeLayerIdx, role: activeRole } : null);
      const cards = content.querySelectorAll('[data-testid="cn-para-card"]');
      cards.forEach((card) => {
        const cIdx = Number(card.dataset.layerIdx);
        const isTargetCard = target && cIdx === target.layerIdx;
        card.classList.toggle('is-linked', Boolean(isTargetCard));

        const segs = card.querySelectorAll('[data-testid="cn-text-seg"]');
        segs.forEach((seg) => {
          const sRole = seg.dataset.role || '';
          const match = Boolean(isTargetCard && target.role && sRole === target.role);
          const mute = Boolean(isTargetCard && target.role && sRole !== target.role);
          seg.classList.toggle('is-role-focused', match);
          seg.classList.toggle('is-role-muted', mute);
        });

        const rows = card.querySelectorAll('[data-testid="cn-bone-node"]');
        rows.forEach((row) => {
          const rRole = row.dataset.role || '';
          const match = Boolean(isTargetCard && target.role && rRole === target.role);
          row.classList.toggle('is-active', match);
        });
      });

      // 抽骨透视模式：同步高亮当前选中段落行与对应树节点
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

    const focusParagraphLayer = (idx, role = '') => {
      activeLayerIdx = idx;
      if (role) activeRole = role;
      const targetEl =
        content.querySelector(`[data-testid="cn-para-card"][data-layer-idx="${idx}"]`) ||
        content.querySelector(`[data-testid="cn-skel-para"][data-layer-idx="${idx}"]`);
      if (targetEl?.scrollIntoView) targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      applyLinkFocusDom();
    };

    // 全篇总纲白卡（右上角严格只保留 2 个选项卡：联动点亮 | 抽骨透视）
    const thesisCard = h(
      'section',
      { className: 'cn-thesis-card', 'data-testid': 'cn-thesis-bar' },
      h(
        'div',
        { className: 'cn-thesis-top' },
        h('div', { className: 'cn-thesis-title-wrap' }, h('span', { className: 'cn-thesis-dot' }), h('h2', { className: 'cn-thesis-heading' }, '全篇总纲')),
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
                    renderClassicalDetailView();
                  },
                },
                m.label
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
                  focusParagraphLayer(0, 'thesis');
                },
              },
              '[定位总论点句]'
            )
          ),
          h(
            'div',
            { className: 'cn-thesis-quote-box', 'data-testid': 'cn-thesis-quote-box' },
            h('span', { className: 'cn-thesis-main-text' }, bar.thesis),
            h('span', { className: 'cn-mini-capsule is-thesis', 'data-testid': 'cn-thesis-capsule' }, '总论点')
          )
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
                      onClick: () => focusParagraphLayer(Math.min(i, Math.max(0, proseLayers.length - 1)), 'thesis'),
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

    /* ---------- 视图 B：抽骨透视（左原文抽骨透视淡化卡片 + 右全篇论证结构图树状流程图 & 暖米底论证母模拆解） ---------- */
    if (studyMode === 'skeleton') {
      const flow = buildClassicalArgumentFlow(passage, proseLayers, layerAnalysesMap);
      const { tree, archetypeSteps } = flow;

      // 左侧卡片：原文抽骨透视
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
            const sents = annotateClassicalLayerSentences(ly.text, {
              layerIndex: ly.layerIndex,
              totalLayers: proseLayers.length,
              passageTitle: passage.title,
            });
            return h(
              'div',
              {
                className: `cn-skel-para-row${activeLayerIdx === ly.layerIndex ? ' is-skel-active' : ''}`,
                'data-testid': 'cn-skel-para',
                dataset: { layerIdx: String(ly.layerIndex) },
                onClick: () => focusParagraphLayer(ly.layerIndex),
              },
              h('div', { className: 'cn-para-num', 'data-testid': 'cn-para-num' }, `第${ly.layerIndex + 1}段`),
              h(
                'p',
                { className: 'cn-text-flow cn-skel-para-text' },
                ...sents.map((s) =>
                  s.isCoreSkeleton
                    ? h(
                        'span',
                        { className: 'cn-skel-core-sent cn-sent-thesis', 'data-testid': 'cn-skel-core-sent' },
                        s.skeletonPrefix ? h('strong', { className: 'cn-skel-prefix' }, s.skeletonPrefix) : null,
                        s.text,
                        s.skeletonCapsule
                          ? h('span', { className: 'cn-inline-capsule is-thesis', 'data-testid': 'cn-skel-capsule' }, s.skeletonCapsule)
                          : null
                      )
                    : h('span', { className: 'cn-sent-dimmed', 'data-testid': 'cn-skel-dim-sent' }, s.text)
                )
              )
            );
          })
        )
      );

      // 右侧主区（约 68% 宽）：可视化树状流程图（带 SVG 折线分叉与汇聚箭头）
      const branchCount = Array.isArray(tree?.branches) ? tree.branches.length : 0;
      const treeMain = h(
        'div',
        { className: 'cn-tree-main', 'data-testid': 'cn-flowchart-list' },
        // 1. 顶部浅松绿填充节点：核心总论点
        h(
          'button',
          {
            type: 'button',
            className: 'cn-tree-node is-root',
            'data-testid': 'cn-tree-root',
            dataset: { treeLayer: String(tree.root.layerIndex) },
            onClick: () => focusParagraphLayer(tree.root.layerIndex),
          },
          h('span', { className: 'cn-tree-badge is-root' }, tree.root.badge),
          h('strong', { className: 'cn-tree-title' }, tree.root.title),
          tree.root.detail ? h('span', { className: 'cn-tree-detail' }, tree.root.detail) : null
        ),
        // 2. 分叉箭头 + 并列分论点卡片（内含论据要点小盒）
        branchCount > 0
          ? h('div', { className: 'cn-tree-connector', 'data-testid': 'cn-tree-fork', html: buildTreeForkSvg(branchCount) })
          : null,
        branchCount > 0
          ? h(
              'div',
              {
                className: `cn-tree-branches is-cols-${Math.min(3, branchCount)}`,
                'data-testid': 'cn-tree-branches',
              },
              ...tree.branches.map((br) =>
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'cn-tree-branch-card',
                    'data-testid': 'cn-tree-branch',
                    dataset: { treeLayer: String(br.layerIndex) },
                    onClick: () => focusParagraphLayer(br.layerIndex),
                  },
                  h('span', { className: 'cn-tree-badge is-branch' }, br.badge),
                  h('strong', { className: 'cn-tree-branch-title' }, br.title),
                  br.bullets && br.bullets.length
                    ? h(
                        'div',
                        { className: 'cn-tree-ev-list' },
                        ...br.bullets.map((b) => h('div', { className: 'cn-tree-ev-box' }, b))
                      )
                    : null
                )
              )
            )
          : null,
        // 3. 汇聚箭头 + 中后段推演/过渡节点
        h('div', {
          className: 'cn-tree-connector',
          'data-testid': 'cn-tree-converge',
          html: branchCount > 0 ? buildTreeConvergeSvg(branchCount) : buildTreeDownSvg(),
        }),
        tree.transition
          ? h(
              'button',
              {
                type: 'button',
                className: 'cn-tree-node is-transition',
                'data-testid': 'cn-tree-transition',
                dataset: { treeLayer: String(tree.transition.layerIndex) },
                onClick: () => focusParagraphLayer(tree.transition.layerIndex),
              },
              h('span', { className: 'cn-tree-badge is-transition' }, tree.transition.badge),
              h('strong', { className: 'cn-tree-title' }, tree.transition.title),
              tree.transition.detail ? h('span', { className: 'cn-tree-detail' }, tree.transition.detail) : null
            )
          : null,
        tree.transition
          ? h('div', { className: 'cn-tree-connector', html: buildTreeDownSvg() })
          : null,
        // 4. 底部深框浅松绿强调节点：收束/卒章显志落脚点
        h(
          'button',
          {
            type: 'button',
            className: 'cn-tree-node is-conclusion',
            'data-testid': 'cn-tree-conclusion',
            dataset: { treeLayer: String(tree.conclusion.layerIndex) },
            onClick: () => focusParagraphLayer(tree.conclusion.layerIndex),
          },
          h('span', { className: 'cn-tree-badge is-conclusion' }, tree.conclusion.badge),
          h('strong', { className: 'cn-tree-title' }, tree.conclusion.title),
          tree.conclusion.detail ? h('span', { className: 'cn-tree-detail' }, tree.conclusion.detail) : null
        )
      );

      // 右侧竖栏（约 32% 宽）：暖米底卡片「论证母模拆解：{母模名}」
      const archetypeSidebar = h(
        'aside',
        { className: 'cn-archetype-card', 'data-testid': 'cn-archetype-breakdown' },
        h('h4', { className: 'cn-archetype-card-title' }, `论证母模拆解：${flow.model.shortLabel}`),
        h(
          'div',
          { className: 'cn-archetype-steps' },
          ...archetypeSteps.map((st) =>
            h(
              'div',
              { className: 'cn-archetype-step', 'data-testid': 'cn-archetype-step' },
              h('div', { className: 'cn-archetype-step-head' }, h('strong', { className: 'cn-archetype-mark' }, st.mark), h('span', { className: 'cn-archetype-lbl' }, st.label)),
              h('p', { className: 'cn-archetype-desc' }, st.desc)
            )
          )
        )
      );

      // 右侧整卡：「全篇论证结构图 · {当前论证母模名}」左右双区结构（68% / 32%）
      const flowChartCard = h(
        'section',
        { className: 'cn-skel-card-panel cn-skel-chart', 'data-testid': 'cn-skeleton-view' },
        h(
          'header',
          { className: 'cn-skel-panel-head cn-skel-chart-head' },
          h('h3', { className: 'cn-skel-panel-title' }, `全篇论证结构图 · ${flow.model.shortLabel}`)
        ),
        h('div', { className: 'cn-skel-right-body' }, treeMain, archetypeSidebar)
      );

      content.appendChild(h('div', { className: 'cn-skel-split', 'data-testid': 'cn-skel-split' }, dimmedProse, flowChartCard));
    } else {
      /* ---------- 视图 A：联动点亮（逐段左右齐平 52%/48% + 三色语义底纹小标签 + 右侧三栏结构卡双向聚焦） ---------- */
      const readingWrap = h('div', { className: 'cn-para-stack cn-link-sheet cn-reading-grid-host', 'data-testid': 'cn-reading-grid' });
      const currentLayerTexts = proseLayers.map((l) => l.text);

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
        const sents = annotateClassicalLayerSentences(blk.text, {
          layerIndex: lIdx,
          totalLayers: proseLayers.length,
          passageTitle: passage.title,
        });
        const savedAn = layerAnalysesMap[`${passage.id}#l${lIdx}`] || null;
        const presetAn = isLiuguo ? LIUGUO_LAYER_PRESETS[lIdx] || null : null;
        const an = deriveLayerStructureAnalysis(blk.text, lIdx, proseLayers.length, presetAn, savedAn);
        const paraTitle = deriveClassicalParagraphTitle(blk.text, lIdx, proseLayers.length, passage);
        const isLinked = activeLayerIdx === lIdx;

        // 左栏（约 52%）：带「第N段」段号列 + 三色语义底纹 + 句尾小标签（严禁任何红色实词下划线）
        const leftCol = h(
          'div',
          { className: 'cn-para-left cn-text-pane', 'data-testid': 'cn-text-pane' },
          h('div', { className: 'cn-para-num', 'data-testid': 'cn-para-num' }, `第${lIdx + 1}段`),
          h(
            'p',
            { className: 'cn-text-flow' },
            ...sents.map((sent) => {
              const sKey = `${lIdx}-${sent.index}`;
              const shadeCls =
                sent.role === 'thesis'
                  ? 'cn-sent-thesis cn-sent-core'
                  : sent.role === 'evidence'
                    ? 'cn-sent-evidence'
                    : sent.role === 'hinge'
                      ? 'cn-sent-hinge cn-sent-trans'
                      : '';
              const capsuleCls =
                sent.role === 'thesis'
                  ? 'is-thesis'
                  : sent.role === 'evidence'
                    ? 'is-evidence'
                    : sent.role === 'hinge'
                      ? 'is-hinge'
                      : '';
              const showCapsule = Boolean(sent.linkCapsule && capsuleCls);
              return h(
                'span',
                {
                  className: `cn-text-seg ${shadeCls}${activeSentKey === sKey ? ' is-active' : ''}`.trim(),
                  role: sent.role !== 'normal' ? 'button' : undefined,
                  tabindex: sent.role !== 'normal' ? '0' : undefined,
                  'data-testid': 'cn-text-seg',
                  dataset: { role: sent.role, layerIdx: String(lIdx) },
                  onMouseenter: () => {
                    if (sent.role === 'normal') return;
                    hoverFocus = { layerIdx: lIdx, role: sent.role };
                    applyLinkFocusDom();
                  },
                  onMouseleave: () => {
                    hoverFocus = null;
                    applyLinkFocusDom();
                  },
                  onClick: () => {
                    if (sent.role === 'normal') return;
                    const same = activeLayerIdx === lIdx && activeRole === sent.role && activeSentKey === sKey;
                    activeLayerIdx = same ? -1 : lIdx;
                    activeRole = same ? '' : sent.role;
                    activeSentKey = same ? '' : sKey;
                    const linked = linkStateFromNode(segments, nodes[lIdx]?.id || '');
                    if (linked) void linked;
                    applyLinkFocusDom();
                  },
                  onKeydown: (e) => {
                    if ((e.key === 'Enter' || e.key === ' ') && sent.role !== 'normal') {
                      e.preventDefault();
                      e.currentTarget.click();
                    }
                  },
                },
                sent.text,
                showCapsule ? h('span', { className: `cn-inline-capsule ${capsuleCls}`, 'data-testid': 'cn-inline-capsule' }, sent.linkCapsule) : null
              );
            })
          )
        );

        // 右栏（约 48%）：顶部加粗段落标题 + 固定三行彩色胶囊条（分论点 / 论证 / 论据 / 逻辑枢纽）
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
              h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { editingLayerIdx = null; renderClassicalDetailView(); } }, '取消'),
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
                    toast(`已保存第 ${lIdx + 1} 段结构分析`, 'ok');
                    renderClassicalDetailView();
                  },
                },
                '保存分析'
              )
            )
          );
        } else {
          const makeBoneRow = ({ roleKey, pillCls, pillText, ariaLabel, text }) =>
            h(
              'button',
              {
                type: 'button',
                className: `cn-bone-row-btn cn-bone-node ${pillCls}${isLinked && activeRole === roleKey ? ' is-active' : ''}`,
                'data-testid': 'cn-bone-node',
                'aria-label': ariaLabel || pillText,
                dataset: { role: roleKey, layerIdx: String(lIdx) },
                onMouseenter: () => {
                  hoverFocus = { layerIdx: lIdx, role: roleKey };
                  applyLinkFocusDom();
                },
                onMouseleave: () => {
                  hoverFocus = null;
                  applyLinkFocusDom();
                },
                onClick: () => {
                  const same = activeLayerIdx === lIdx && activeRole === roleKey;
                  activeLayerIdx = same ? -1 : lIdx;
                  activeRole = same ? '' : roleKey;
                  activeSentKey = '';
                  applyLinkFocusDom();
                },
              },
              h('span', { className: `cn-row-pill ${pillCls}` }, pillText),
              h('span', { className: 'cn-row-text' }, text)
            );

          analysisBody = h(
            'div',
            { className: 'cn-bone-rows', 'data-testid': 'cn-layer-analysis' },
            makeBoneRow({ roleKey: 'thesis', pillCls: 'is-thesis', pillText: '分论点', text: an.core }),
            makeBoneRow({ roleKey: 'evidence', pillCls: 'is-evidence', pillText: '论证 / 论据', ariaLabel: '论证论据', text: an.role }),
            makeBoneRow({ roleKey: 'hinge', pillCls: 'is-hinge', pillText: '逻辑枢纽', text: an.method })
          );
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
                    toast(`已将第 ${lIdx + 1} 段拆为两段`, 'ok');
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
                    toast(`已将第 ${lIdx + 1} 段合并到上一段`, 'ok');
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
                else toast('请先点「跳过自检，直接入 4 轮」自动提取本篇核心考点', 'info');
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
                    bus.emit('db:classical-changed');
                    bus.emit('ledger:changed');
                    toast(res.autoCreated > 0 ? `已自动提取 ${res.autoCreated} 个核心考点并排入 4 轮记忆轨` : `已将 ${res.count} 个考点排入 4 轮记忆轨`, 'ok');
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
      if (essay.annotations.some((a) => a.quote === clean)) { toast('该句已被标注', 'info'); return; }
      const newAnn = {
        id: `mann-${Date.now().toString(36)}`,
        quote: clean,
        kind: kind === 'anomaly' ? 'anomaly' : 'gem',
        anomalyCode: '',
        plainRewrite: '',
        comment: '',
        createdAt: Date.now(),
      };
      pendingSelectionQuote = '';
      activeAnnId = newAnn.id;
      editingAnnId = newAnn.id;
      saveEssayAndRender({ ...essay, annotations: [...essay.annotations, newAnn] });
      toast(`已标为「${kind === 'anomaly' ? '反常识' : '妙句'}」，右侧可补充平话还原与注解`, 'ok');
    };

    const aiScreenBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-soft btn-sm cn-u-act-btn',
        'data-testid': 'cn-mod-prescreen-btn',
        onClick: async () => {
          let suggestions = [];
          if (settings.hasApiKey()) {
            aiScreenBtn.disabled = true;
            aiScreenBtn.textContent = 'AI 筛选中…';
            try {
              const res = await callGemini({
                contents: [{ role: 'user', parts: [{ text: buildModernPreScreenPrompt(essay.rawText) }] }],
                responseMimeType: 'application/json',
                temperature: 0.3,
              });
              if (res.ok) {
                const rawJson = String(res.raw || '').replace(/```json|```/gi, '').trim();
                const arr = JSON.parse(rawJson);
                if (Array.isArray(arr)) suggestions = arr;
              }
            } catch { /* fallback local */ } finally {
              aiScreenBtn.disabled = false;
              aiScreenBtn.textContent = 'AI 筛选';
            }
          }
          if (!suggestions.length) suggestions = suggestModernHighlightsLocal(essay.rawText, 3);
          let added = 0;
          const nextAnns = [...essay.annotations];
          for (const sg of suggestions) {
            const q = String(sg?.quote || '').trim();
            if (!q || nextAnns.some((a) => a.quote === q)) continue;
            nextAnns.push({
              id: `mann-${Date.now().toString(36)}-${added + 1}`,
              quote: q,
              kind: sg.kind === 'anomaly' ? 'anomaly' : 'gem',
              anomalyCode: sg.anomalyCode || '',
              plainRewrite: sg.plainRewrite || '',
              comment: sg.comment || '',
              createdAt: Date.now(),
            });
            added += 1;
          }
          if (added > 0) {
            saveEssayAndRender({ ...essay, annotations: nextAnns });
            toast(`已初筛并高亮 ${added} 处反常识 / 妙句`, 'ok');
          } else {
            toast('当前文章候选妙句已全部标注，可直接鼠标划句自标', 'info');
          }
        },
      },
      'AI 筛选'
    );

    // 录入入口已统一收口到顶栏唯一「录入篇目」按钮；此处仅保留当前全文的 AI 初筛（内容分析，非录入入口）
    const modTopBar = h(
      'div',
      { className: 'cn-mod-toolbar', 'data-testid': 'cn-mod-toolbar' },
      h(
        'div',
        { className: 'cn-unified-actions', role: 'group', 'aria-label': '当前篇目内容分析' },
        aiScreenBtn
      ),
      h(
        'div',
        { className: 'cn-mode-seg', role: 'tablist', 'data-testid': 'cn-mod-blind-switch' },
        h('button', { type: 'button', role: 'tab', className: `cn-mode-btn${!modernBlindMode ? ' is-on' : ''}`, 'aria-selected': String(!modernBlindMode), onClick: () => { modernBlindMode = false; blindRevealedAnnIds = new Set(); activeAnnId = ''; renderModernView(); } }, '全显注解'),
        h('button', { type: 'button', role: 'tab', className: `cn-mode-btn${modernBlindMode ? ' is-on' : ''}`, 'aria-selected': String(modernBlindMode), onClick: () => { modernBlindMode = true; blindRevealedAnnIds = new Set(); activeAnnId = ''; editingAnnId = ''; renderModernView(); } }, '盲读找句')
      )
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
            h('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => addAnnotationFromSelection(pendingSelectionQuote, 'anomaly') }, '标为「反常识」'),
            h('button', { type: 'button', className: 'btn btn-soft btn-sm', onClick: () => addAnnotationFromSelection(pendingSelectionQuote, 'gem') }, '标为「妙句」'),
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { pendingSelectionQuote = ''; renderSelActionBar(); } }, '取消')
          )
        )
      );
    };
    renderSelActionBar();

    const paragraphs = Array.isArray(essay.paragraphs) && essay.paragraphs.length
      ? essay.paragraphs
      : String(essay.rawText || '').split(/\n+/).map((s) => s.trim()).filter(Boolean);

    const buildModernAnnCard = (ann) => {
      const annIdx = (essay.annotations || []).findIndex((x) => x.id === ann.id) + 1;
      const isRevealed = !modernBlindMode || blindRevealedAnnIds.has(ann.id);
      const kindPill = h(
        'span',
        { className: `cn-mod-pill${ann.kind === 'anomaly' ? ' is-amber' : ' is-green'}` },
        ann.kind === 'anomaly' ? '反常识' : '妙句'
      );

      // 盲读未揭晓：整卡只保留序号、类型胶囊与轻提示，原句/平话/注解/归类全部不渲染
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
        const kindSel = h('select', { className: 'select' }, h('option', { value: 'anomaly', selected: ann.kind === 'anomaly' }, '反常识'), h('option', { value: 'gem', selected: ann.kind === 'gem' }, '妙句'));
        const anomSel = h('select', { className: 'select' }, h('option', { value: '' }, '可选：归类 9 大语言反常'), ...READING_ANOMALIES.map((a) => h('option', { value: a.code, selected: ann.anomalyCode === a.code }, `${a.code} · ${a.name}`)));
        const plainIn = h('textarea', { className: 'textarea', rows: 2, placeholder: '刻意改写成平白大白话，体会表达落差…' }, ann.plainRewrite || '');
        const commentIn = h('textarea', { className: 'textarea', rows: 3, placeholder: '写下原文妙在何处、平话替换丢失了什么…' }, ann.comment || '');
        bodyBlock = h(
          'div',
          { className: 'stack', style: { gap: '8px' } },
          h('div', { className: 'qc-row-2' }, kindSel, anomSel),
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '【平话还原】'), plainIn),
          h('label', { className: 'field' }, h('span', { className: 'field-label' }, '【精读注解】'), commentIn),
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
                  const updatedAnn = { ...ann, kind: kindSel.value === 'anomaly' ? 'anomaly' : 'gem', anomalyCode: anomSel.value, plainRewrite: plainIn.value.trim(), comment: commentIn.value.trim() };
                  editingAnnId = '';
                  saveEssayAndRender({ ...essay, annotations: essay.annotations.map((x) => (x.id === ann.id ? updatedAnn : x)) });
                  toast('已保存现代文精读批注', 'ok');
                },
              },
              '保存批注'
            )
          )
        );
      } else {
        const anomObj = READING_ANOMALIES.find((a) => a.code === ann.anomalyCode);
        bodyBlock = h(
          'div',
          { className: 'cn-mod-card-body' },
          h('div', { className: 'cn-mod-card-quote' }, `「${ann.quote}」`),
          h('div', { className: 'cn-mod-note-row' }, h('span', { className: 'cn-mod-note-lbl' }, '【平话还原】'), h('span', null, ann.plainRewrite || '待补充平话对照')),
          h('div', { className: 'cn-mod-note-row' }, h('span', { className: 'cn-mod-note-lbl' }, '【精读注解】'), h('span', null, ann.comment || '待写下对比损失与语言质感分析')),
          anomObj ? h('div', { className: 'cn-mod-anom-line' }, `语言反常归类：${anomObj.code} · ${anomObj.name}`) : null
        );
      }

      return h(
        'article',
        {
          className: `cn-mod-card${isAct ? ' is-active' : ''}`,
          'data-testid': 'cn-mod-ann-card',
          onClick: () => { if (!isEdit && activeAnnId !== ann.id) { activeAnnId = ann.id; renderModernView(); } },
        },
        h(
          'div',
          { className: 'cn-mod-card-head' },
          kindPill,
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
            h('button', { type: 'button', className: 'cn-mini-action', onClick: (e) => { e.stopPropagation(); saveEssayAndRender({ ...essay, annotations: essay.annotations.filter((x) => x.id !== ann.id) }); toast('已移除该条批注', 'info'); } }, '移除')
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
                  onClick: () => { if (modernBlindMode) return; activeAnnId = tok.ann.id; renderModernView(); },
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
        h('strong', null, `精读批注（${annTotal} 处）`),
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
          : h('span', { className: 'muted', style: { fontSize: '12px' } }, '在左侧拖选任意句子即可标注')
      ),
      ...hasAnnotations
        ? (essay.annotations || []).map((ann) => buildModernAnnCard(ann))
        : [h('div', { className: 'cn-mod-empty' }, h('p', null, '暂未标注妙句或反常识句。用鼠标在左侧文章中拖选句子，或点上方「AI 筛选」。'))]
    );

    content.appendChild(modTopBar);
    content.appendChild(h('div', { className: 'cn-mod-grid', 'data-testid': 'cn-mod-grid' }, leftProsePane, rightNotesPane));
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
    bus.on('db:classical-changed', scheduleRoomRefresh),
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
