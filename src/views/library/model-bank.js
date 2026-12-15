/**
 * 「模型错题库」主视图（Task 2 · Swiss Editorial + 宣纸目录排版）
 *
 * - 顶部状态流：待整理 / 攻克中（水位提示）/ 已掌握
 * - 右侧衍生入口：认知自测卡 (N) 与 《个人高频触发词总表》（红绿双栏对照 + 遮右栏快刷 + A4 打印）
 * - 左栏 260px 模型树（带统一总账朱砂预警圆点 ● N次）+ 右栏主配角分层清单：
 *   ① 主角完整卡（占活性水位，含 ★1~★5 复杂度与病灶微标）
 *   ② 配角接口 · 自动关联索引（极轻单行索引条，直达所属主卡，绝不重复占水位）
 * - 右侧顶部遇预警亮起柔和暖琥珀「二次暴露预警横幅」+ 一键「去拆招」
 */
import { h, clear } from '../../core/dom.js';
import { preserveScroll } from '../../core/scroll-guard.js';
import { db } from '../../core/db.js';
import { bus } from '../../core/bus.js';
import { renderRichText } from '../../core/tex.js';
import { isDue } from '../../core/review.js';
import { excludeReserveDerived } from '../../core/review-enroll.js';
import { openProblemsPrintModal, triggerSystemPrint } from '../../core/print-engine.js';
import { loadUnifiedLedger, buildSubjectAttributionStats } from '../../core/weakness-stats.js';
import { readActionLogs } from '../../core/bank-usage.js';
import { loadModernEssays } from '../../core/chinese-study.js';
import {
  computeCPathologyStats,
  renderCPathologyTrendSvg,
} from '../../core/dual-track-review.js';
import { PATHOLOGIES, getSubjectDictionary } from '../../core/taxonomy-dictionary.js';
import { computeGlobalCounts } from '../../core/train-engine.js';
import {
  buildModelIndex,
  buildTriggerSignalsTable,
  buildTriggerTablePrintHtml,
  applyMistakeCardPatch,
  formatMistakeTitle,
  MISTAKE_STATUS_META,
} from '../../core/mistake-card.js';
import {
  saveBankReturnContext,
  loadBankReturnContext,
  filterModelTree,
  findClassicMasterForModel,
  normalizeMasterRichText,
} from '../../core/master-anatomy.js';
import { openQuickCaptureModal } from '../../components/quick-capture-modal.js?v=36';
import { openModal, openDeleteConfirmModal } from '../../components/modal.js';
import { openLightbox } from '../../components/lightbox.js';
import { toast } from '../../components/toast.js';
import { renderSourceBankView } from './source-bank.js?v=2';
import { recommendReserveVariants } from '../../core/source-bank.js';
import { getReservePool } from '../../core/reserve-bank.js';
import { reserveItemToPaperView, savePastPaperToWrongBank } from '../../core/past-papers.js';

/**
 * 打开《个人高频触发词总表》弹窗（红绿双栏 + 一键遮右栏快刷 + A4 速查纸打印）
 */
export function openTriggerSignalsModal(problems, { subject = 'all' } = {}) {
  const rows = buildTriggerSignalsTable(problems, { subject });
  let maskRight = false;
  const peeked = new Set();

  const tableHost = h('div', { className: 'trig-table-host', 'data-testid': 'trigger-table-host' });
  const maskBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      'data-testid': 'trigger-mask-toggle',
      onClick: () => {
        maskRight = !maskRight;
        peeked.clear();
        maskBtn.textContent = maskRight ? '显示全部右栏' : '遮右栏快刷';
        maskBtn.classList.toggle('btn-soft', maskRight);
        renderTable();
      },
    },
    '遮右栏快刷'
  );

  const printBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-primary btn-sm',
      'data-testid': 'trigger-print-btn',
      disabled: rows.length === 0,
      onClick: () => {
        const html = buildTriggerTablePrintHtml(rows, { hideRight: maskRight });
        triggerSystemPrint(html);
      },
    },
    '打印 A4 考前速查纸'
  );

  function renderTable() {
    clear(tableHost);
    if (!rows.length) {
      tableHost.appendChild(
        h(
          'div',
          { className: 'mb-empty-inline' },
          h('p', null, '还没有沉淀高频触发词。在「+ 极速录入」或错题四格决策卡中填写「硬触发词」后，这里会自动汇总去重。')
        )
      );
      return;
    }

    const bodyRows = rows.map((r, i) => {
      const hidden = maskRight && !peeked.has(r.signal);
      const rightCell = h(
        'td',
        {
          className: `trig-col-r${hidden ? ' is-masked' : ''}`,
          title: hidden ? '点击翻开本行第一刀' : '',
          onClick: () => {
            if (!maskRight) return;
            if (peeked.has(r.signal)) peeked.delete(r.signal);
            else peeked.add(r.signal);
            renderTable();
          },
        },
        hidden
          ? h('span', { className: 'trig-mask-pill' }, '点击揭晓条件反射第一刀')
          : h('div', { className: 'trig-move-text', html: renderRichText(r.firstMove) })
      );

      return h(
        'tr',
        null,
        h(
          'td',
          { className: 'trig-col-l' },
          h(
            'div',
            { className: 'trig-sig-line' },
            h('span', { className: 'trig-idx' }, String(i + 1)),
            h('span', { className: 'trig-word' }, r.signal),
            h('span', { className: 'trig-freq' }, `×${r.count}`)
          ),
          h(
            'div',
            { className: 'trig-models' },
            ...r.leadModels.map((m) => h('span', { className: 'mb-mini-tag' }, m))
          )
        ),
        rightCell
      );
    });

    tableHost.appendChild(
      h(
        'div',
        { className: 'trig-table-scroll' },
        h(
          'table',
          { className: 'trig-table' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', { className: 'trig-col-l' }, '题干伪装触发词（见词警觉）'),
              h('th', { className: 'trig-col-r' }, '条件反射第一刀（正确切入）')
            )
          ),
          h('tbody', null, ...bodyRows)
        )
      )
    );
  }

  renderTable();

  openModal({
    title: `《个人高频触发词总表》（${rows.length} 条）`,
    large: true,
    body: h(
      'div',
      { className: 'stack' },
      h(
        'div',
        { className: 'row-between', style: { flexWrap: 'wrap', gap: '8px' } },
        h('span', { className: 'muted', style: { fontSize: '12.5px' } }, '自动聚合全部前台错题的硬触发词与正确触发路径，支持考前遮右栏快刷与 A4 打印。'),
        h('div', { className: 'row', style: { gap: '6px' } }, maskBtn, printBtn)
      ),
      tableHost
    ),
    actions: [{ label: '关闭', variant: 'btn-outline' }],
  });
}

function parseBankHashQuery() {
  const raw = String(location.hash || '');
  const qIdx = raw.indexOf('?');
  if (qIdx < 0) return {};
  const params = new URLSearchParams(raw.slice(qIdx + 1));
  const out = {};
  for (const [k, v] of params.entries()) out[k] = v;
  return out;
}

function inferSubjectForTag(key, fallbackSubject = 'all') {
  const k = String(key || '').trim();
  const mathDict = getSubjectDictionary('math');
  const physDict = getSubjectDictionary('physics');
  if (mathDict && (mathDict.leadModels?.includes(k) || mathDict.supportModels?.includes(k))) return 'math';
  if (physDict && (physDict.leadModels?.includes(k) || physDict.supportModels?.includes(k))) return 'physics';
  return fallbackSubject === 'math' ? 'math' : 'physics';
}

export async function renderModelBankTab(rootEl, { rerender, refreshCounts, initialOpenSource = false, initialOpenKb = false, onHeadingChange = null } = {}) {
  const [allProblems, progresses, reviews, allCards, allPassages, allClassicalPts, reservePool] = await Promise.all([
    db.getAll('problems').catch(() => []),
    db.getAll('progress').catch(() => []),
    db.getAll('reviews').catch(() => []),
    db.getAll('cards').catch(() => []),
    db.getAll('passages').catch(() => []),
    db.getAll('classicalPoints').catch(() => []),
    getReservePool().catch(() => []),
  ]);

  // 严格前台隔离：排除 isReserve === true 与「仅存入原题与答案库」归档题（不占错题攻克水位）
  const problems = allProblems.filter(
    (p) => p?.isReserve !== true && p?.sourceArchiveOnly !== true && p?.mistakeCardExt?.sourceArchiveOnly !== true
  );
  problems.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));

  const ledger = await loadUnifiedLedger({ problems, progress: progresses, reviews, cards: allCards });
  const revMap = new Map(reviews.map((r) => [r.problemId, r]));

  const globalCounts = computeGlobalCounts({
    problems: allProblems,
    reviews,
    cards: allCards,
    passages: allPassages,
    classicalPoints: allClassicalPts,
    // 现代文 7 天复盘已全链路废除，复盘统计不再读取 pauseNotes
    pauseNotes: [],
    ledger,
  });
  const aCardCount = globalCounts.cardsBadgeCount;

  const query = parseBankHashQuery();
  const savedCtx = loadBankReturnContext();
  const shouldRestore = query.restore === '1' && savedCtx;
  const isStatsView = query.view === 'stats';
  const wantOpenSource = Boolean(initialOpenSource || initialOpenKb || query.view === 'source' || query.openKb === '1');

  // 严格单科隔离（杜绝物数混排）：仅允许 'physics' | 'math'
  const resolvedInitSubject =
    query.subject === 'math'
      ? 'math'
      : query.subject === 'physics'
        ? 'physics'
        : shouldRestore && (savedCtx.subject === 'math' || savedCtx.subject === 'physics')
          ? savedCtx.subject
          : 'physics';

  const state = {
    status: ['inbox', 'active', 'mastered'].includes(query.status)
      ? query.status
      : (shouldRestore && ['inbox', 'active', 'mastered'].includes(savedCtx.status) ? savedCtx.status : 'active'),
    subject: resolvedInitSubject,
    selectedModel: query.model
      ? query.model
      : (shouldRestore && savedCtx.selectedModel ? savedCtx.selectedModel : '__ALL__'),
    onlyWithProblems: shouldRestore ? savedCtx.onlyWithProblems !== false : true,
    mobileTreeOpen: false,
    viewMode: wantOpenSource && !isStatsView ? 'source' : 'mistakes', // 'mistakes' | 'source'
    showPathologyPanel: isStatsView,
    statsOnlyMode: isStatsView,
    variantOffset: 0, // 同模型变式推荐「换一批」轮换偏移
  };
  const selectedIds = new Set();

  const rememberContextBeforeNav = () => {
    saveBankReturnContext({
      subject: state.subject,
      selectedModel: state.selectedModel,
      status: state.status,
      onlyWithProblems: state.onlyWithProblems,
      scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
      view: state.statsOnlyMode ? 'stats' : state.viewMode === 'source' ? 'source' : 'bank',
    });
  };

  // 如果当前单科攻克中为空而待整理有题（且未显式指定状态），自动落到待整理避免空白错觉
  if (!query.status && !shouldRestore) {
    const initIdx = buildModelIndex(problems, { subject: state.subject, status: state.status });
    if (initIdx.statusCounts.active === 0 && initIdx.statusCounts.inbox > 0) {
      state.status = 'inbox';
    }
  }

  const viewSwitchBar = h('div', { className: 'mb-view-bar', 'data-testid': 'mb-view-bar' });
  const topBar = h('div', { className: 'mb-topbar', 'data-testid': 'mb-topbar' });
  const mainShell = h('div', { className: 'mb-shell', 'data-testid': 'mb-shell' });
  const mobileTreeToggleHost = h('div', { className: 'mb-mobile-tree-bar', 'data-testid': 'mb-mobile-tree-bar' });
  const treePanel = h('aside', { className: 'mb-tree-panel', 'aria-label': '标准模型目录树', 'data-testid': 'mb-model-tree' });
  const listPanel = h('section', { className: 'mb-list-panel', 'data-testid': 'mb-list-panel' });
  const pathologyHost = h('section', { className: 'mb-pathology-host hidden', 'data-testid': 'mb-pathology-panel' });
  const sourceHost = h('div', { className: 'mb-source-host hidden', 'data-testid': 'mb-source-host' });
  let sourceCleanup = null;

  async function mountSourceBank() {
    if (typeof sourceCleanup === 'function') {
      sourceCleanup();
      sourceCleanup = null;
    }
    clear(sourceHost);
    sourceCleanup = await renderSourceBankView(sourceHost, {
      subject: state.subject,
      onSubjectChange: (nextSubj) => {
        state.subject = nextSubj === 'math' ? 'math' : 'physics';
        state.selectedModel = '__ALL__';
        onHeadingChange?.({ subject: state.subject, viewMode: state.viewMode });
        renderViewSwitchBar();
      },
      onMutated: () => {
        rerender?.();
      },
    });
  }

  mainShell.appendChild(mobileTreeToggleHost);
  mainShell.appendChild(treePanel);
  mainShell.appendChild(listPanel);

  function renderViewSwitchBar() {
    clear(viewSwitchBar);
    const subjLabel = state.subject === 'math' ? '数学' : '物理';
    const subjTriggerTotal = buildTriggerSignalsTable(problems, { subject: state.subject }).length;

    viewSwitchBar.appendChild(
      h(
        'div',
        { className: 'mb-view-tabs', role: 'tablist', 'aria-label': '错题库双视图切换' },
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            className: `mb-view-tab${state.viewMode === 'mistakes' ? ' is-on' : ''}`,
            'aria-selected': String(state.viewMode === 'mistakes'),
            'data-testid': 'mb-view-mistakes',
            onClick: () => {
              if (state.viewMode === 'mistakes') return;
              state.viewMode = 'mistakes';
              renderAll();
            },
          },
          '错题攻克（按模型）'
        ),
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            className: `mb-view-tab${state.viewMode === 'source' ? ' is-on' : ''}`,
            'aria-selected': String(state.viewMode === 'source'),
            'data-testid': 'mb-view-source',
            onClick: async () => {
              if (state.viewMode === 'source') return;
              state.viewMode = 'source';
              await mountSourceBank();
              renderAll();
            },
          },
          '原题与答案库'
        )
      )
    );

    viewSwitchBar.appendChild(
      h(
        'div',
        { className: 'mb-deriv-links' },
        h('span', { className: 'mb-subj-lock-pill', 'data-testid': 'mb-subj-lock-pill' }, `当前单科：${subjLabel}`),
        h(
          'button',
          {
            type: 'button',
            className: 'mb-deriv-btn is-accent',
            'data-testid': 'mb-trigger-table-btn',
            onClick: () => openTriggerSignalsModal(problems, { subject: state.subject }),
          },
          `${subjLabel}触发词总表 (${subjTriggerTotal})`
        )
      )
    );
  }

  function renderTopBar(index) {
    clear(topBar);
    const subjTotal = (index.statusCounts.inbox || 0) + (index.statusCounts.active || 0) + (index.statusCounts.mastered || 0);
    const statusPills = h(
      'div',
      { className: 'mb-status-pills', role: 'tablist', 'aria-label': '错题状态流' },
      ...['inbox', 'active', 'mastered'].map((st) => {
        const meta = MISTAKE_STATUS_META[st];
        const cnt = index.statusCounts[st] || 0;
        const on = state.status === st;
        return h(
          'button',
          {
            type: 'button',
            role: 'tab',
            className: `mb-status-pill${on ? ' is-on' : ''}`,
            'aria-selected': String(on),
            'data-testid': `mb-status-${st}`,
            onClick: () => {
              state.status = st;
              state.selectedModel = '__ALL__';
              renderAll();
            },
          },
          h('span', null, meta.label),
          h('span', { className: `mb-pill-num${st === 'active' ? ' is-water' : ''}` }, st === 'active' ? `水位 ${cnt}` : String(cnt))
        );
      })
    );

    topBar.appendChild(statusPills);
    topBar.appendChild(
      h(
        'div',
        { className: 'mb-count-summary', 'data-testid': 'mb-count-summary' },
        `${state.subject === 'math' ? '数学' : '物理'}错题总计 ${subjTotal} 题（攻克中水位 ${index.statusCounts.active || 0} 题）`
      )
    );
  }

  function renderTree(index) {
    clear(treePanel);
    clear(mobileTreeToggleHost);

    const activeModelLabel =
      state.selectedModel === '__ALL__'
        ? `全部模型清单（${index.visibleLeadCards.length} 题）`
        : state.selectedModel;

    mobileTreeToggleHost.appendChild(
      h(
        'button',
        {
          type: 'button',
          className: `mb-mobile-tree-toggle${state.mobileTreeOpen ? ' is-open' : ''}`,
          'aria-expanded': String(state.mobileTreeOpen),
          'data-testid': 'mb-mobile-tree-toggle',
          onClick: () => {
            state.mobileTreeOpen = !state.mobileTreeOpen;
            renderTree(index);
          },
        },
        h('span', { className: 'mb-mobile-tree-toggle-lbl' }, '切换模型'),
        h('span', { className: 'mb-mobile-tree-toggle-cur' }, activeModelLabel),
        h('span', { className: 'mb-mobile-tree-toggle-arrow', 'aria-hidden': 'true' }, state.mobileTreeOpen ? '▴' : '▾')
      )
    );
    treePanel.classList.toggle('is-mobile-open', state.mobileTreeOpen);

    // 严格单科切换（彻底取消「全部（物数混排）」）
    const subjBar = h(
      'div',
      { className: 'mb-tree-subj is-dual', 'data-testid': 'mb-tree-subj' },
      ...[['physics', '物理'], ['math', '数学']].map(([k, lbl]) =>
        h(
          'button',
          {
            type: 'button',
            className: `mb-subj-btn${state.subject === k ? ' is-on' : ''}`,
            'data-testid': `mb-subj-${k}`,
            onClick: () => {
              if (state.subject === k) return;
              state.subject = k;
              state.selectedModel = '__ALL__';
              selectedIds.clear();
              renderAll();
            },
          },
          lbl
        )
      )
    );
    treePanel.appendChild(subjBar);

    // 顶部「仅看有题」开关（默认开启，隐藏 0 题空模型）
    const onlyCb = h('input', {
      type: 'checkbox',
      checked: state.onlyWithProblems,
      'data-testid': 'mb-only-with-problems',
      onChange: () => {
        state.onlyWithProblems = onlyCb.checked;
        renderTree(index);
      },
    });
    treePanel.appendChild(
      h(
        'label',
        { className: 'mb-tree-filter-bar' },
        onlyCb,
        h('span', { className: 'mb-tree-filter-lbl' }, '仅看有题'),
        h('span', { className: 'mb-tree-filter-hint' }, state.onlyWithProblems ? '已隐藏空模型' : '显示全部目录')
      )
    );

    const allLeadTotal = index.visibleLeadCards.length;
    treePanel.appendChild(
      h(
        'button',
        {
          type: 'button',
          className: `mb-tree-item mb-tree-all${state.selectedModel === '__ALL__' ? ' is-on' : ''}`,
          onClick: () => {
            state.selectedModel = '__ALL__';
            state.mobileTreeOpen = false;
            renderAll();
          },
        },
        h('span', { className: 'mb-tree-name' }, '全部模型清单'),
        h('span', { className: 'mb-tree-cnt' }, `${allLeadTotal} 题`)
      )
    );

    const visibleTree = filterModelTree(index.tree, {
      onlyWithProblems: state.onlyWithProblems,
      selectedModel: state.selectedModel,
    });

    const treeScroll = h('div', { className: 'mb-tree-scroll' });
    if (!visibleTree.length) {
      treeScroll.appendChild(
        h(
          'div',
          { className: 'mb-tree-empty' },
          h('span', null, '当前筛选下暂无有题模型'),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              onClick: () => {
                state.onlyWithProblems = false;
                renderTree(index);
              },
            },
            '展开全部模型目录'
          )
        )
      );
    }

    for (const grp of visibleTree) {
      const hasAny = grp.nodes.some((n) => n.leadCount > 0 || n.supportCount > 0 || ledger.byTag.get(n.model)?.triggered);
      const grpTotal = grp.nodes.reduce((a, n) => a + n.leadCount, 0);
      const grpEl = h(
        'details',
        { className: 'mb-tree-group', open: hasAny || grp.nodes.some((n) => n.model === state.selectedModel) },
        h(
          'summary',
          { className: 'mb-tree-topic' },
          h('span', { className: 'mb-tree-chevron', 'aria-hidden': 'true' }),
          h('span', { className: 'mb-tree-topic-name' }, grp.topicName),
          grpTotal > 0 ? h('span', { className: 'mb-tree-topic-cnt' }, String(grpTotal)) : null
        ),
        h(
          'div',
          { className: 'mb-tree-nodes' },
          ...grp.nodes.map((node) => {
            const led = ledger.byTag.get(node.model);
            const isWarn = Boolean(led?.triggered);
            const isOn = state.selectedModel === node.model;
            return h(
              'button',
              {
                type: 'button',
                className: `mb-tree-item mb-tree-child${isOn ? ' is-on' : ''}${node.leadCount === 0 && node.supportCount === 0 && !isWarn ? ' is-dim' : ''}`,
                'data-model': node.model,
                onClick: () => {
                  state.selectedModel = node.model;
                  state.mobileTreeOpen = false;
                  renderAll();
                },
              },
              h('span', { className: 'mb-tree-name' }, node.model),
              h(
                'span',
                { className: 'mb-tree-badges' },
                isWarn ? h('span', { className: 'mb-warn-dot', title: `累计失误 ${led.totalCount} 次，触发薄弱预警` }, `● ${led.totalCount}`) : null,
                node.leadCount > 0 ? h('span', { className: 'mb-tree-cnt' }, String(node.leadCount)) : null,
                node.supportCount > 0 ? h('span', { className: 'mb-tree-sup', title: `含 ${node.supportCount} 条配角关联索引（不占水位）` }, `+${node.supportCount}`) : null
              )
            );
          })
        )
      );
      treeScroll.appendChild(grpEl);
    }
    treePanel.appendChild(treeScroll);
  }

  function renderRightPanel(index) {
    clear(listPanel);

    // 1. 暖琥珀色二次暴露预警横幅（严格按当前单科过滤，并与同屏主卡数统一口径）
    const subjWarnings = (ledger.secondaryWarnings || []).filter(
      (w) => inferSubjectForTag(w.key, state.subject) === state.subject
    );
    const activeWarning = state.selectedModel !== '__ALL__'
      ? subjWarnings.find((w) => w.key === state.selectedModel)
      : subjWarnings[0];

    if (activeWarning) {
      const ch = activeWarning.channels;
      const parts = [];
      const curBucketLeadCnt = index.byModel.get(activeWarning.key)?.leadCards?.length || 0;
      if (ch.lead) parts.push(`主卡 ${curBucketLeadCnt || ch.lead}`);
      if (ch.support) parts.push(`配角 ${ch.support}`);
      if (ch.flashcard) parts.push(`自测本 ${ch.flashcard}`);
      if (ch.action) parts.push(`失误动作 ${ch.action}`);

      const warnSubj = state.subject;
      listPanel.appendChild(
        h(
          'div',
          { className: 'mb-exposure-banner', role: 'status', 'data-testid': 'mb-exposure-banner' },
          h(
            'div',
            { className: 'mb-exposure-text' },
            h('span', { className: 'mb-exposure-dot', 'aria-hidden': 'true' }, '●'),
            h(
              'span',
              null,
              h('strong', null, `二次暴露预警 · 【${activeWarning.key}】`),
              ` 累计暴露 ${activeWarning.totalCount} 次（${parts.join(' · ')}）`
            )
          ),
          h(
            'a',
            {
              href: `#/train?mode=action&action=${encodeURIComponent(activeWarning.key)}&subject=${warnSubj}`,
              className: 'btn btn-primary btn-sm mb-exposure-cta',
              'data-testid': 'mb-exposure-cta',
            },
            '一键生成 6 题专项动作包 →'
          )
        )
      );
    }

    // 决定当前展示的主角完整卡与配角关联索引
    let leadList = [];
    let supportRefs = [];
    if (state.selectedModel === '__ALL__') {
      leadList = index.visibleLeadCards;
      // 全部视图下汇总所有带配角关联的轻量索引条
      for (const bucket of index.byModel.values()) {
        for (const sr of bucket.supportRefs) supportRefs.push(sr);
      }
    } else {
      const bucket = index.byModel.get(state.selectedModel);
      leadList = bucket ? bucket.leadCards : [];
      supportRefs = bucket ? bucket.supportRefs : [];
    }

    // 2. 顶部微工具条（标题 + 批量打印/删除）
    const selCount = selectedIds.size;
    const headRow = h(
      'div',
      { className: 'mb-list-head' },
      h(
        'div',
        { className: 'mb-list-title-wrap' },
        h('h2', { className: 'mb-list-title' }, state.selectedModel === '__ALL__' ? `${MISTAKE_STATUS_META[state.status].label} · 全部模型` : state.selectedModel),
        h('span', { className: 'mb-list-sub' }, `主角完整卡 ${leadList.length} 题（占水位）${supportRefs.length ? ` · 配角关联索引 ${supportRefs.length} 条（不占水位）` : ''}`)
      ),
      h(
        'div',
        { className: 'row', style: { gap: '6px', flexWrap: 'wrap' } },
        selCount > 0
          ? h(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                onClick: () => {
                  const chosen = problems.filter((p) => selectedIds.has(p.id));
                  openProblemsPrintModal(chosen);
                },
              },
              `打印所选 (${selCount})`
            )
          : null
      )
    );
    listPanel.appendChild(headRow);

    // 2.5 置顶区：暖金边框「经典母题 · 分步解剖」
    const pinnedMaster = findClassicMasterForModel(problems, state.selectedModel, { subject: state.subject });
    if (pinnedMaster) {
      const mRec = pinnedMaster.rec;
      const mCard = pinnedMaster.card;
      listPanel.appendChild(
        h(
          'section',
          { className: 'mb-master-pin', 'data-testid': 'mb-classic-master-card' },
          h(
            'div',
            { className: 'mb-master-pin-body' },
            h(
              'div',
              { className: 'mb-master-kicker' },
              h('span', { className: 'mb-master-star-badge' }, '★ 经典母题 · 分步解剖'),
              h('span', { className: 'mb-master-model-tag' }, mCard.leadModel)
            ),
            h('h3', { className: 'mb-master-title', html: renderRichText(normalizeMasterRichText(formatMistakeTitle(mRec))) }),
            h('p', { className: 'mb-master-steps' }, '① 破题切入口 · ② 核心推演链 · ③ 核心知识点 · ④ 万能解题模板 · ⑤ 易错点与坑位')
          ),
          h(
            'div',
            { className: 'mb-master-actions' },
            h(
              'a',
              {
                href: `#/library/master/${encodeURIComponent(mRec.id)}`,
                className: 'btn btn-primary btn-sm',
                'data-testid': 'mb-open-master-anatomy',
                onClick: rememberContextBeforeNav,
              },
              '进入五步解剖 →'
            )
          )
        )
      );
    } else {
      const firstLead = leadList[0] || null;
      listPanel.appendChild(
        h(
          'section',
          { className: 'mb-master-empty', 'data-testid': 'mb-classic-master-empty' },
          h(
            'div',
            { className: 'mb-master-empty-text' },
            h('strong', null, state.selectedModel === '__ALL__' ? '尚未设定经典母题' : `「${state.selectedModel}」暂未设定经典母题`),
            h('span', null, '可从下方错题晋升一道最典型的母题，开启标准五步拆解法深度剖析。')
          ),
          h(
            'div',
            { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
            firstLead
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-outline btn-sm',
                    'data-testid': 'mb-quick-promote-master',
                    onClick: async () => {
                      const updated = applyMistakeCardPatch(firstLead.rec, { isClassicMaster: true });
                      await db.put('problems', updated);
                      bus.emit('ledger:changed');
                      toast(`已将《${firstLead.card.title}》设为经典母题`, 'ok');
                      rerender?.();
                    },
                  },
                  `★ 将「${firstLead.card.title.slice(0, 12)}」设为母题`
                )
              : null,
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-soft btn-sm',
                onClick: () =>
                  openQuickCaptureModal({
                    initialMode: 'science',
                    initialTab: 'B',
                    initialSubject: state.subject === 'math' ? 'math' : 'physics',
                    prefill: {
                      ...(state.selectedModel !== '__ALL__' ? { leadModel: state.selectedModel } : {}),
                      isClassicMaster: true,
                    },
                  }),
              },
              '+ 录入经典母题'
            )
          )
        )
      );
    }

    // 3. 上区：主角完整卡（细横线高密度排版 · 精简 2~3 标签 + 唯一「四格解析 →」按钮）
    const leadSection = h('div', { className: 'mb-zone', 'data-testid': 'mb-lead-zone' });
    leadSection.appendChild(h('div', { className: 'mb-zone-label' }, `模型错题清单（${leadList.length} 题 · 计入攻克水位）`));

    if (!leadList.length) {
      leadSection.appendChild(
        h(
          'div',
          { className: 'mb-empty-inline' },
          h('p', null, state.selectedModel === '__ALL__' ? `当前「${MISTAKE_STATUS_META[state.status].label}」下暂无主角错题卡。` : `【${state.selectedModel}】下暂无主角完整卡。`),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              onClick: () =>
                openQuickCaptureModal({
                  initialMode: 'science',
                  initialTab: 'B',
                  initialSubject: state.subject === 'math' ? 'math' : 'physics',
                  prefill: state.selectedModel !== '__ALL__' ? { leadModel: state.selectedModel } : null,
                }),
            },
            '录入一道该模型错题'
          )
        )
      );
    } else {
      const listEl = h('div', { className: 'mb-hairline-list' });
      for (const { rec, card } of leadList) {
        const rev = revMap.get(rec.id);
        const checked = selectedIds.has(rec.id);
        const cb = h('input', {
          type: 'checkbox',
          checked,
          'aria-label': `勾选 ${formatMistakeTitle(rec)}`,
          onChange: () => {
            if (cb.checked) selectedIds.add(rec.id);
            else selectedIds.delete(rec.id);
            renderRightPanel(index);
          },
        });
        // 主角完整卡：仅保留 2~3 枚高价值标签（模型胶囊 + 精简星级 + 经典母题/待测），零剧透
        const conciseTags = [
          h('span', { className: 'mb-lead-pill' }, card.leadModel),
          h('span', { className: `mb-star-badge${card.difficulty >= 4 ? ' is-amber' : ''}` }, `${card.difficultyMeta.star}${card.difficulty >= 4 ? ' 压轴' : ''}`),
          card.isClassicMaster
            ? h('span', { className: 'mb-master-mini' }, '★ 经典母题')
            : (rev && isDue(rev) ? h('span', { className: 'mb-due-pill' }, '第7天待测') : null),
        ].filter(Boolean).slice(0, 3);

        listEl.appendChild(
          h(
            'article',
            { className: `mb-row${checked ? ' is-sel' : ''}`, dataset: { id: rec.id } },
            h('label', { className: 'mb-row-check' }, cb),
            h(
              'div',
              { className: 'mb-row-main' },
              h(
                'div',
                { className: 'mb-row-top' },
                h(
                  'a',
                  {
                    href: `#/library/problem/${encodeURIComponent(rec.id)}`,
                    className: 'mb-row-title',
                    onClick: rememberContextBeforeNav,
                    html: renderRichText(normalizeMasterRichText(formatMistakeTitle(rec))),
                  }
                )
              ),
              h('div', { className: 'mb-row-meta' }, ...conciseTags)
            ),
            h(
              'div',
              { className: 'mb-row-actions' },
              h(
                'a',
                {
                  href: `#/library/problem/${encodeURIComponent(rec.id)}`,
                  className: 'btn btn-outline btn-sm',
                  'data-testid': 'open-detail',
                  onClick: rememberContextBeforeNav,
                },
                '四格解析 →'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm mb-row-del-btn',
                  'data-testid': 'mb-delete-problem',
                  'aria-label': `删除错题 ${formatMistakeTitle(rec)}`,
                  title: '删除该错题（写入墓碑防回弹）',
                  onClick: (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const dispTitle = formatMistakeTitle(rec);
                    openDeleteConfirmModal({
                      title: '删除这道错题？',
                      targetName: dispTitle,
                      message: '将同步清理该题在「3 轮裸题快辨」「动作特训」「复盘统计」与「认知自测本」中的关联记录，并写入云端同步墓碑（多端同步不回弹）。',
                      onConfirm: async () => {
                        await db.deleteProblem(rec.id, { confirmed: true });
                        const idxPos = problems.findIndex((p) => p.id === rec.id);
                        if (idxPos >= 0) problems.splice(idxPos, 1);
                        revMap.delete(rec.id);
                        selectedIds.delete(rec.id);
                        ledger = await loadUnifiedLedger().catch(() => ledger);
                        toast(`已删除《${dispTitle}》（已写墓碑防回弹）`, 'ok');
                        preserveScroll(() => renderAll());
                      },
                    });
                  },
                },
                '删除'
              )
            )
          )
        );
      }
      leadSection.appendChild(listEl);
    }
    listPanel.appendChild(leadSection);

    // 4. 下区：配角接口 · 自动关联索引（极轻单行索引条，不重复占水位）
    if (supportRefs.length > 0) {
      const supSection = h('div', { className: 'mb-zone mb-support-zone', 'data-testid': 'mb-support-zone' });
      supSection.appendChild(
        h(
          'div',
          { className: 'mb-zone-label' },
          `配角接口 · 自动关联索引（${supportRefs.length} 条 · 不重复占攻克水位）`
        )
      );
      const supList = h('div', { className: 'mb-support-list' });
      for (const sr of supportRefs) {
        supList.appendChild(
          h(
            'a',
            {
              href: `#/library/problem/${encodeURIComponent(sr.id)}`,
              className: 'mb-support-row',
              'data-testid': 'mb-support-ref',
              onClick: rememberContextBeforeNav,
            },
            h('span', { className: 'mb-sup-tag' }, sr.supportModel),
            h('span', { className: 'mb-sup-title' }, sr.title),
            h('span', { className: 'mb-sup-owner' }, `所属主卡：${sr.ownerLeadModel}`),
            h('span', { className: 'mb-sup-go' }, '直达主卡 →')
          )
        );
      }
      supSection.appendChild(supList);
      listPanel.appendChild(supSection);
    }

    // 5. 下区：同模型变式巩固（原书题库 · 后台静默弹药库按模型变式推送）
    renderVariantZone(index, leadList);
  }

  function renderVariantZone(index, leadList) {
    // 确定当前攻克模型与难度：优先选定模型，否则取首张主卡
    const curModel =
      state.selectedModel !== '__ALL__'
        ? state.selectedModel
        : (leadList[0]?.card?.leadModel || '');
    const curDifficulty = Number(leadList[0]?.card?.difficulty) || 3;

    const zone = h('section', { className: 'mb-zone mb-variant-zone', 'data-testid': 'mb-variant-zone' });
    const headLabel = curModel
      ? `同模型变式巩固 · 原书题库（后台弹药库按【${curModel}】推送）`
      : '同模型变式巩固 · 原书题库';

    // 若未锁定模型且无主卡，静默跳过（不渲染空区）
    if (!curModel) return;

    // 一次多取若干候选，按 variantOffset 轮换，支持「换一批」
    const PAGE = 3;
    const variants = recommendReserveVariants({
      subject: state.subject,
      reservePool,
      problems,
      leadModel: curModel,
      chapter: curModel,
      difficulty: curDifficulty,
      limit: (state.variantOffset + PAGE) * 2,
    });
    const shown = variants.slice(state.variantOffset, state.variantOffset + PAGE);
    const hasMore = variants.length > state.variantOffset + PAGE;

    zone.appendChild(
      h(
        'div',
        { className: 'mb-zone-label' },
        h('span', null, headLabel),
        h(
          'span',
          { className: 'mb-variant-count', 'data-testid': 'mb-variant-count' },
          `匹配 ${variants.length} 道变式`
        )
      )
    );

    if (!shown.length) {
      zone.appendChild(
        h(
          'div',
          { className: 'mb-empty-inline' },
          h('p', null, `后台书本题库暂未找到【${curModel}】的更多同模型变式（或已全部收录进个人自录）。`)
        )
      );
    } else {
      const variantList = h('div', { className: 'mb-variant-list' });
      for (const v of shown) {
        const it = v.item;
        const fp = it.fingerprint || {};
        const srcLabel = [
          it.bookName || '',
          it.printedPage ? `P${it.printedPage}` : '',
          it.qKey ? `第${it.qKey}题` : '',
        ].filter(Boolean).join(' · ') || it.source || '原书题库';
        const imgs = (Array.isArray(it.images) ? it.images : []).filter((im) => im?.src);
        const stemText = String(it.stem || it.title || '').trim();

        const addBtn = h(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            'data-testid': 'mb-variant-add-wrong',
            onClick: async () => {
              try {
                const paper = reserveItemToPaperView(it);
                if (it.analysis) paper.analysis = it.analysis;
                await savePastPaperToWrongBank(paper);
                bus.emit('db:problems-changed');
                bus.emit('ledger:changed');
                toast(`已将原书变式「${srcLabel}」收进个人错题并进入 1/7/30 复习轨`, 'ok');
                rerender?.();
              } catch (err) {
                toast(err?.message || '收录失败', 'err');
              }
            },
          },
          '做错收录进个人错题'
        );

        variantList.appendChild(
          h(
            'article',
            { className: 'card card-pad mb-variant-card', 'data-testid': 'mb-variant-card' },
            h(
              'div',
              { className: 'sb-card-tags' },
              h('span', { className: 'mb-lead-pill' }, fp.leadModel || '原书题'),
              h('span', { className: 'mb-star-badge' }, `★${v.difficulty}`),
              h('span', { className: 'sb-source-label' }, srcLabel)
            ),
            stemText ? h('div', { className: 'sb-stem reflow-text', html: renderRichText(normalizeMasterRichText(stemText)) }) : null,
            imgs.length
              ? h(
                  'div',
                  { className: 'fg-orig-gallery sb-gallery' },
                  ...imgs.slice(0, 2).map((im) =>
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'fg-orig-img-btn sb-img-btn',
                        onClick: () => openLightbox({ title: `${srcLabel} · 原题图`, imgSrc: im.src }),
                      },
                      h('img', { src: im.src, alt: '原题图', style: { maxHeight: '160px' } })
                    )
                  )
                )
              : null,
            it.analysis
              ? h(
                  'details',
                  { className: 'fold orig-answer-fold sb-answer-fold' },
                  h('summary', { className: 'orig-answer-summary' }, h('span', null, '展开原书解析 ▾')),
                  h('div', { className: 'fold-body', html: renderRichText(normalizeMasterRichText(String(it.analysis))) })
                )
              : null,
            h('div', { className: 'sb-card-actions' }, addBtn)
          )
        );
      }
      zone.appendChild(variantList);
    }

    // 换一批（有更多候选时展示）
    if (hasMore || state.variantOffset > 0) {
      zone.appendChild(
        h(
          'div',
          { className: 'row', style: { gap: '8px', marginTop: '8px' } },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              'data-testid': 'mb-variant-shuffle',
              onClick: () => {
                state.variantOffset += PAGE;
                if (state.variantOffset >= variants.length) state.variantOffset = 0;
                renderRightPanel(index);
              },
            },
            '换一批变式 →'
          ),
          state.variantOffset > 0
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm',
                  onClick: () => {
                    state.variantOffset = 0;
                    renderRightPanel(index);
                  },
                },
                '回到首批'
              )
            : null
        )
      );
    }

    listPanel.appendChild(zone);
  }

  let activeStatsSubject = 'physics';

  function renderPathologyPanel(index) {
    clear(pathologyHost);
    if (!state.showPathologyPanel) return;
    const cStats = computeCPathologyStats({ problems });
    const pCounts = ledger.pathologyCounts || {};
    const subjAttr = buildSubjectAttributionStats({
      problems,
      actionLogs: readActionLogs(),
      modernEssays: loadModernEssays(),
    });

    const dueCount = globalCounts.fourRoundDue;
    const warnings = ledger.secondaryWarnings || [];

    // V2.0 按学科切分真实归因分布面板（物理 P1~P4 + 25+1 / 数学五格 + 10类运算本月第N次 / 现代文十类错因 + 语言反常盲区）
    const renderSubjectAttrBody = () => {
      if (activeStatsSubject === 'physics') {
        const maxFault = Math.max(1, ...subjAttr.physics.faults.map((f) => f.count));
        const activeModels = subjAttr.physics.modelDistribution.filter((m) => m.count > 0);
        return h(
          'div',
          { className: 'mb-c-grid', 'data-testid': 'stats-attr-physics' },
          h(
            'div',
            { className: 'mb-c-box' },
            h('div', { className: 'mb-zone-label' }, `物理四类过程卡点（P1~P4 · 共 ${subjAttr.physics.totalProblems} 题）`),
            h(
              'div',
              { className: 'mb-c-bars' },
              ...subjAttr.physics.faults.map((f) =>
                h(
                  'div',
                  { className: 'mb-c-bar-row' },
                  h('span', { className: 'mb-c-bar-name' }, `${f.short} · ${f.label}`),
                  h('div', { className: 'mb-c-bar-track' }, h('div', { className: 'mb-c-bar-fill', style: { width: `${f.count ? Math.max(10, Math.round((f.count / maxFault) * 100)) : 0}%` } })),
                  h('span', { className: 'mb-c-bar-val' }, `${f.count} 次`)
                )
              )
            )
          ),
          h(
            'div',
            { className: 'mb-c-box' },
            h('div', { className: 'mb-zone-label' }, '物理 25+1 封闭模型分布'),
            activeModels.length
              ? h(
                  'div',
                  { className: 'mb-c-pills' },
                  ...activeModels.slice(0, 14).map((m) =>
                    h('span', { className: 'mb-c-pill is-hit', title: m.groupLabel }, `${m.name}（${m.groupLabel}）· ${m.count}`)
                  )
                )
              : h('p', { className: 'muted', style: { fontSize: '13px', margin: '4px 0' } }, '暂无物理模型错题，录入物理错题后将自动按 25+1 体系汇总分布。')
          )
        );
      }

      if (activeStatsSubject === 'math') {
        const maxGrid = Math.max(1, ...subjAttr.math.fiveGrids.map((g) => g.count));
        return h(
          'div',
          { className: 'stack', style: { gap: '12px' }, 'data-testid': 'stats-attr-math' },
          h(
            'div',
            { className: 'mb-c-grid' },
            h(
              'div',
              { className: 'mb-c-box' },
              h('div', { className: 'mb-zone-label' }, `数学五格表失分分布（共 ${subjAttr.math.totalProblems} 题 · 禁用“粗心”）`),
              h(
                'div',
                { className: 'mb-c-bars' },
                ...subjAttr.math.fiveGrids.map((g) =>
                  h(
                    'div',
                    { className: 'mb-c-bar-row' },
                    h('span', { className: 'mb-c-bar-name' }, g.label),
                    h('div', { className: 'mb-c-bar-track' }, h('div', { className: 'mb-c-bar-fill', style: { width: `${g.count ? Math.max(10, Math.round((g.count / maxGrid) * 100)) : 0}%` } })),
                    h('span', { className: 'mb-c-bar-val' }, `${g.count} 次`)
                  )
                )
              )
            ),
            h(
              'div',
              { className: 'mb-c-box' },
              h('div', { className: 'mb-zone-label' }, '10 类可诊断运算故障频次（本月第 N 次）'),
              h(
                'div',
                { className: 'mb-c-pills', 'data-testid': 'stats-math-calc-faults' },
                ...subjAttr.math.calcFaults.map((cf) =>
                  h(
                    'span',
                    { className: `mb-c-pill${cf.monthCount > 0 || cf.totalCount > 0 ? ' is-hit' : ''}` },
                    cf.monthCount > 0
                      ? `${cf.name} · 本月第 ${cf.monthCount} 次（累计 ${cf.totalCount}）`
                      : `${cf.name} · 累计 ${cf.totalCount}`
                  )
                )
              )
            )
          ),
          subjAttr.math.verifyActions.length
            ? h(
                'div',
                { className: 'mb-c-box', 'data-testid': 'stats-math-verify-card' },
                h('div', { className: 'mb-zone-label' }, `考前 10 秒验算固定动作小卡纸（${subjAttr.math.verifyActions.length} 条）`),
                h('div', { className: 'mb-c-pills' }, ...subjAttr.math.verifyActions.slice(0, 12).map((va) => h('span', { className: 'mb-c-pill is-hit' }, `⏱ ${va}`)))
              )
            : null
        );
      }

      // modern 现代文
      const maxMod = Math.max(1, ...subjAttr.modern.readingFaults.map((f) => f.count));
      return h(
        'div',
        { className: 'mb-c-grid', 'data-testid': 'stats-attr-modern' },
        h(
          'div',
          { className: 'mb-c-box' },
          h('div', { className: 'mb-zone-label' }, `现代文阅读十类错因 A~J（共 ${subjAttr.modern.essayCount} 篇）`),
          h(
            'div',
            { className: 'mb-c-bars' },
            ...subjAttr.modern.readingFaults.map((f) =>
              h(
                'div',
                { className: 'mb-c-bar-row' },
                h('span', { className: 'mb-c-bar-name' }, `${f.code} · ${f.name}`),
                h('div', { className: 'mb-c-bar-track' }, h('div', { className: 'mb-c-bar-fill', style: { width: `${f.count ? Math.max(10, Math.round((f.count / maxMod) * 100)) : 0}%` } })),
                h('span', { className: 'mb-c-bar-val' }, `${f.count} 次`)
              )
            )
          )
        ),
        h(
          'div',
          { className: 'mb-c-box' },
          h('div', { className: 'mb-zone-label' }, '九类语言反常覆盖与盲区'),
          h(
            'div',
            { className: 'mb-c-pills', 'data-testid': 'stats-modern-anomalies' },
            ...subjAttr.modern.anomalyCoverage.map((a) =>
              h(
                'span',
                { className: `mb-c-pill${a.isBlindSpot ? ' is-warn' : a.totalCount > 0 ? ' is-hit' : ''}` },
                `${a.label || a.name || a.short} · 自划${a.userCount}/AI${a.aiCount}${a.isBlindSpot ? ' ⚠盲区' : ''}`
              )
            )
          )
        )
      );
    };

    const subjectAttrCard = h(
      'section',
      { className: 'card card-pad stack mb-subj-attr-card', 'data-testid': 'stats-subject-attribution' },
      h(
        'div',
        { className: 'row-between', style: { flexWrap: 'wrap', gap: '8px' } },
        h(
          'div',
          null,
          h('h2', { className: 'mb-list-title' }, '按学科真实归因分布（V2.0）'),
          h('div', { className: 'mb-list-sub' }, '物理 P1~P4 与 25+1 模型 · 数学五格表与 10 类运算故障 · 现代文十类错因与语言反常覆盖盲区')
        ),
        h(
          'div',
          { className: 'mb-subj-tabs', role: 'tablist' },
          ...[
            { key: 'physics', label: '物理归因' },
            { key: 'math', label: '数学五格' },
            { key: 'modern', label: '现代文盲区' },
          ].map((tab) =>
            h(
              'button',
              {
                type: 'button',
                role: 'tab',
                'aria-selected': String(activeStatsSubject === tab.key),
                className: `mb-subj-tab${activeStatsSubject === tab.key ? ' is-on' : ''}`,
                'data-testid': `stats-tab-${tab.key}`,
                onClick: () => {
                  activeStatsSubject = tab.key;
                  renderPathologyPanel(index);
                },
              },
              tab.label
            )
          )
        )
      ),
      renderSubjectAttrBody()
    );

    // 顶部 3 张核心指标卡
    const topWeakSection = cStats.bySection[0]?.name || '';
    const kpiGrid = h(
      'div',
      { className: 'stats-kpi-grid', 'data-testid': 'stats-kpi-grid' },
      h(
        'article',
        { className: 'card stats-kpi-card' },
        h('div', { className: 'stats-kpi-label' }, '模型错题水位'),
        h('div', { className: 'stats-kpi-val' }, `${index.statusCounts.active}`, h('span', { className: 'stats-kpi-unit' }, ' 题攻克中')),
        h('div', { className: 'stats-kpi-sub' }, `已掌握 ${index.statusCounts.mastered} 题 · 待整理 ${index.statusCounts.inbox} 题`)
      ),
      h(
        'article',
        { className: 'card stats-kpi-card' },
        h('div', { className: 'stats-kpi-label' }, '薄弱模型预警'),
        h('div', { className: 'stats-kpi-val is-warn' }, `${warnings.length}`, h('span', { className: 'stats-kpi-unit' }, ' 项触发预警')),
        h('div', { className: 'stats-kpi-sub' }, `今日待检复习 ${dueCount} 项 · 认知自测本 ${aCardCount} 条`)
      ),
      h(
        'article',
        { className: 'card stats-kpi-card' },
        h('div', { className: 'stats-kpi-label' }, 'C 类动作与计算失误'),
        h('div', { className: 'stats-kpi-val is-pine' }, `${cStats.summary.totalCErrors}`, h('span', { className: 'stats-kpi-unit' }, ' 次')),
        h('div', { className: 'stats-kpi-sub' }, topWeakSection ? `涉及 ${cStats.bySection.length} 个动作板块 · 最高频：${topWeakSection}` : '暂无 C 类动作/计算失误记录')
      )
    );

    // 薄弱模型预警区（可直达异法混排）
    const warningCard = h(
      'section',
      { className: 'card card-pad stack stats-warn-card', 'data-testid': 'stats-weak-models' },
      h(
        'div',
        { className: 'row-between', style: { flexWrap: 'wrap', gap: '8px' } },
        h(
          'div',
          null,
          h('h2', { className: 'mb-list-title' }, '薄弱模型预警'),
          h('div', { className: 'mb-list-sub' }, `跨主卡 / 配角 / 自测本 / 失误动作累计 ≥ ${ledger.threshold} 次自动上榜，可直达异法混排专攻`)
        ),
        h('a', { href: '#/library/bank', className: 'btn btn-outline btn-sm' }, '进入模型错题库 →')
      ),
      warnings.length
        ? h(
            'div',
            { className: 'stats-warn-list' },
            ...warnings.slice(0, 6).map((w) => {
              const ch = w.channels || {};
              const isActionDominant = (ch.action || 0) + (ch.support || 0) >= (ch.lead || 0);
              const wSubj = inferSubjectForTag(w.key, state.subject);
              return h(
                'div',
                { className: 'stats-warn-row' },
                h(
                  'div',
                  { className: 'stats-warn-info' },
                  h('span', { className: 'mb-warn-dot' }, `● ${w.totalCount} 次`),
                  h('strong', null, w.key),
                  h('span', { className: 'stats-warn-detail' }, `主卡 ${ch.lead || 0} · 配角 ${ch.support || 0} · 自测 ${ch.flashcard || 0} · 动作 ${ch.action || 0}`)
                ),
                h(
                  'div',
                  { className: 'row', style: { gap: '6px' } },
                  h(
                    'a',
                    {
                      href: `#/train/mix?model=${encodeURIComponent(w.key)}&subject=${wSubj}`,
                      className: 'btn btn-primary btn-sm',
                      'data-testid': 'stats-goto-mix',
                    },
                    '直达异法混排 →'
                  ),
                  h('a', { href: `#/train/action?action=${encodeURIComponent(w.key)}&subject=${wSubj}`, className: 'btn btn-outline btn-sm' }, '去动作特训')
                )
              );
            })
          )
        : h('p', { className: 'muted', style: { fontSize: '13.5px', margin: '4px 0 0' } }, '当前无达到预警阈值的薄弱模型，保持按节律复习即可。')
    );

    const sectionBars = cStats.bySection.length
      ? h(
          'div',
          { className: 'mb-c-bars' },
          ...cStats.bySection.slice(0, 8).map((sec) =>
            h(
              'div',
              { className: 'mb-c-bar-row' },
              h('span', { className: 'mb-c-bar-name' }, sec.name),
              h(
                'div',
                { className: 'mb-c-bar-track' },
                h('div', { className: 'mb-c-bar-fill', style: { width: `${Math.max(6, sec.errorRatePct)}%` } })
              ),
              h('span', { className: 'mb-c-bar-val' }, `${sec.errorRatePct}% (${sec.cCount}/${sec.totalCount})`)
            )
          )
        )
      : h('p', { className: 'muted', style: { fontSize: '13px', margin: '4px 0' } }, '暂无动作与计算失误记录。遇到跳步、看错符号或漏画受力时，点右上角「+ 极速录入 → 计算跳步 / 漏画受力」1 键计次。');

    pathologyHost.appendChild(
      h(
        'div',
        { className: 'stack', style: { gap: '16px' } },
        kpiGrid,
        subjectAttrCard,
        warningCard,
        h(
          'div',
          { className: 'card card-pad stack mb-c-panel' },
          h(
            'div',
            { className: 'row-between', style: { flexWrap: 'wrap', gap: '8px' } },
            h(
              'div',
              null,
              h('h2', { className: 'mb-list-title' }, '失误统计 · C 类分类计次与近 14 天趋势'),
              h('div', { className: 'mb-list-sub' }, `累计 C 类失误 ${cStats.summary.totalCErrors} 次 · 聚焦动作与计算失误分类计次及近 14 天趋势分析`)
            )
          ),
          h(
            'div',
            { className: 'mb-c-pills' },
            ...PATHOLOGIES.map((pt) =>
              h('span', { className: `mb-c-pill${(pCounts[pt.code] || 0) > 0 ? ' is-hit' : ''}` }, `${pt.label} · ${pCounts[pt.code] || 0}`)
            )
          ),
          h(
            'div',
            { className: 'mb-c-grid' },
            h(
              'div',
              { className: 'mb-c-box' },
              h('div', { className: 'mb-zone-label' }, '各动作 / 板块失误占比'),
              sectionBars
            ),
            h(
              'div',
              { className: 'mb-c-box' },
              h('div', { className: 'mb-zone-label' }, '近 14 天失误率趋势'),
              h('div', { className: 'mb-c-trend-wrap', html: renderCPathologyTrendSvg(cStats.dailyTrend) })
            )
          )
        )
      )
    );
  }

  function renderAll() {
    const index = buildModelIndex(problems, { subject: state.subject, status: state.status });
    const statsIndex = state.statsOnlyMode ? buildModelIndex(problems, { subject: 'all', status: 'active' }) : index;
    const hideMainForStats = state.statsOnlyMode && state.showPathologyPanel;
    const isSourceMode = state.viewMode === 'source' && !hideMainForStats;

    onHeadingChange?.({ subject: state.subject, viewMode: state.viewMode });
    viewSwitchBar.classList.toggle('hidden', hideMainForStats);
    topBar.classList.toggle('hidden', hideMainForStats || isSourceMode);
    pathologyHost.classList.toggle('hidden', !state.showPathologyPanel || isSourceMode);
    mainShell.classList.toggle('hidden', isSourceMode || hideMainForStats);
    sourceHost.classList.toggle('hidden', !isSourceMode);

    if (!hideMainForStats) {
      renderViewSwitchBar();
    }
    if (hideMainForStats) {
      renderPathologyPanel(statsIndex);
    } else if (!isSourceMode) {
      renderTopBar(index);
      renderTree(index);
      renderRightPanel(index);
    }
  }

  rootEl.appendChild(viewSwitchBar);
  rootEl.appendChild(topBar);
  rootEl.appendChild(pathologyHost);
  rootEl.appendChild(mainShell);
  rootEl.appendChild(sourceHost);
  if (state.viewMode === 'source' && !state.statsOnlyMode) {
    await mountSourceBank();
  }
  renderAll();

  if (query.openTriggers === '1') {
    setTimeout(() => openTriggerSignalsModal(problems, { subject: state.subject }), 60);
  }
  if (shouldRestore && savedCtx.scrollY > 0 && typeof window !== 'undefined') {
    requestAnimationFrame(() => window.scrollTo(0, savedCtx.scrollY));
  }

  let refreshTimer = null;
  const scheduleRerender = () => {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      rerender?.();
    }, 60);
  };
  const offs = [
    bus.on('ledger:changed', scheduleRerender),
    bus.on('db:problems-changed', scheduleRerender),
    bus.on('review:changed', scheduleRerender),
    bus.on('sync:merged', scheduleRerender),
  ];

  return () => {
    if (refreshTimer) clearTimeout(refreshTimer);
    if (typeof sourceCleanup === 'function') sourceCleanup();
    offs.forEach((off) => off());
  };
}
