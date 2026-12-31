/**
 * 文言精读台 V3 · 前端精简视图组件
 * - 5 类句内标志词过滤胶囊（时间/官职、论点/语气、转换/连词、由景入议、△ 隐性断点）+ 展开全部译文开关
 * - 左侧原文切片栏：buildAnnotatedSegments 精确锚点渲染、按需折叠译文、轻量气泡标不熟
 * - 右侧脉络栏：按 layout 自动路由（chain 纵向简洁链路 / graph 结构网图，奏疏附轻语境条）
 * - 多材料视图：顶部「双/多文本关系一句话卡」+ 下方独立 chain/graph（2则宽屏并列、3则或窄屏页签）+ crossRef 跳转高亮
 * - 不熟标记汇总页：仅 3 类细粒度页签（严禁整篇标签）+ 高频聚合胶囊 + 遮挡结论 + 复制为 Markdown + ✓ 已掌握
 */
import { h, clear } from '../../core/dom.js';
import { toast } from '../../components/toast.js';
import { renderClassicalKnowledgeGraphHtml } from '../../core/chinese-study.js';
import {
  GENRE_LABELS,
  ARG_TYPE_LABELS,
  MARKER_CATEGORIES,
  MARKER_CATEGORY_LIST,
  KEY_SENTENCE_ROLES,
  BOOKMARK_CATEGORIES,
  BOOKMARK_REASONS,
  stripAuthorAndEra,
  formatMaterialLabel,
  formatClassicalDisplayTitle,
  repairBlockBoundaryPunctuation,
  resolveEffectiveKeySentences,
  buildLayeredAnnotatedSegments,
  getAvailableMarkerCategories,
  buildV3GraphData,
  aggregateBookmarks,
  exportBookmarksToMarkdown,
  loadClassicalBookmarks,
  upsertClassicalBookmark,
  markClassicalBookmarkMastered,
  removeClassicalBookmark,
} from '../../core/classical-structure-v3.js';

const REASON_LIST = [...BOOKMARK_REASONS];

function stageToneClass(stage = '') {
  if (stage === '生议') return 'is-lavender';
  if (['驳斥俗见', '正反对比'].includes(stage)) return 'is-terracotta';
  if (['核心冲突', '转折应对', '任务困境', '摆弊献策', '摹景'].includes(stage)) return 'is-amber';
  if (['结果影响', '结局评价', '归结主旨', '恳切收束'].includes(stage)) return 'is-slate';
  return 'is-sage';
}

function relevanceBadgeClass(rel = '') {
  if (rel === '强挂钩') return 'is-strong';
  if (rel === '平行并置') return 'is-parallel';
  return 'is-partial';
}

/**
 * 渲染文言精读台 V3 主体（同时支持单篇 5 体裁与多材料 genre === 'multi'）
 */
export function renderClassicalV3DetailBody({
  passage,
  analysisV3,
  container,
  onOpenBookmarks,
  onBookmarkChanged,
}) {
  const availableMarkerCats = getAvailableMarkerCategories(analysisV3);
  const activeMarkerCats = new Set(availableMarkerCats);
  let savedMarkerCats = null; // 「全部隐藏」前记住的当前可用勾选集合，供「恢复标注」一键还原
  const unitViewModes = new Map(); // material.id -> 'text' | 'diagram'（默认 'text'）
  const getUnitViewMode = (matId) => (unitViewModes.get(matId) === 'diagram' ? 'diagram' : 'text');
  const allAnalysisBlocks = analysisV3?.genre === 'multi'
    ? (Array.isArray(analysisV3.materials) ? analysisV3.materials : []).flatMap((m) => Array.isArray(m?.blocks) ? m.blocks : [])
    : (Array.isArray(analysisV3?.blocks) ? analysisV3.blocks : []);
  const hasAnyTranslation = allAnalysisBlocks.some((b) => Boolean(String(b?.translation || '').trim()));
  let expandAllTrans = false;
  const expandedTransKeys = new Set();
  let activeBlockKey = '';
  let activeMultiTabIdx = 0;
  let activePopover = null; // { kind: 'marker'|'sentence'|'slice'|'multi', anchorKey, ... }

  const passageId = passage?.id || '';
  const passageTitle = formatClassicalDisplayTitle(
    passage || analysisV3,
    analysisV3?.title || '文言精读'
  );

  const getBookmarks = () => loadClassicalBookmarks();
  const findByTarget = (targetKey) => getBookmarks().find((b) => b.targetKey === targetKey && !b.mastered) || null;
  const countPendingBookmarks = () => aggregateBookmarks(getBookmarks()).total;

  const notifyBookmarkChange = () => {
    if (typeof onBookmarkChanged === 'function') onBookmarkChanged();
  };

  function closePopover() {
    if (!activePopover) return;
    activePopover = null;
    draw();
  }

  /** 构建轻量标不熟气泡表单（支持 4 个可选原因胶囊 + 单行可选自注） */
  function buildBookmarkForm({
    category,
    targetKey,
    materialId = '',
    blockId = '',
    title = '',
    excerpt = '',
    conclusion = '',
    aggTag = '',
    defaultReason = '',
  }) {
    const existing = findByTarget(targetKey);
    let selectedReason = existing?.reason || defaultReason || '';
    const noteInput = h('input', {
      type: 'text',
      className: 'input v3-pop-note-input',
      value: existing?.note || '',
      placeholder: '单行可选自注（如：易漏看承接省略 / 错判转折点）',
      'data-testid': 'v3-pop-note-input',
    });

    const reasonBtns = [];
    const reasonWrap = h(
      'div',
      { className: 'v3-pop-reasons', 'data-testid': 'v3-pop-reasons' },
      ...REASON_LIST.map((r) => {
        const btn = h(
          'button',
          {
            type: 'button',
            className: `v3-reason-chip${selectedReason === r ? ' is-on' : ''}`,
            'data-reason': r,
            onClick: (e) => {
              e.stopPropagation();
              selectedReason = selectedReason === r ? '' : r;
              reasonBtns.forEach((b) => b.classList.toggle('is-on', b.getAttribute('data-reason') === selectedReason));
            },
          },
          r
        );
        reasonBtns.push(btn);
        return btn;
      })
    );

    const saveBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        'data-testid': 'v3-pop-save-bm',
        onClick: (e) => {
          e.stopPropagation();
          upsertClassicalBookmark({
            category,
            targetKey,
            passageId,
            passageTitle,
            materialId,
            blockId,
            title,
            excerpt,
            conclusion,
            aggTag,
            reason: selectedReason,
            note: noteInput.value.trim(),
            mastered: false,
          });
          toast(existing ? '已更新不熟标记' : `已加入「${BOOKMARK_CATEGORIES[category]}」`, 'ok', 2400);
          activePopover = null;
          notifyBookmarkChange();
          draw();
        },
      },
      existing ? '★ 更新不熟标记' : '★ 标不熟'
    );

    const removeBtn = existing
      ? h(
          'button',
          {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            'data-testid': 'v3-pop-remove-bm',
            onClick: (e) => {
              e.stopPropagation();
              removeClassicalBookmark(targetKey);
              toast('已取消该项不熟标记', 'info', 2000);
              activePopover = null;
              notifyBookmarkChange();
              draw();
            },
          },
          '取消标记'
        )
      : null;

    return h(
      'div',
      { className: 'v3-pop-bm-form', onClick: (e) => e.stopPropagation() },
      h('div', { className: 'v3-pop-sub-label' }, '薄弱原因（可选）'),
      reasonWrap,
      noteInput,
      h(
        'div',
        { className: 'v3-pop-actions' },
        removeBtn,
        saveBtn
      )
    );
  }

  /** 构建点击标志词 / △ 隐性断点后弹出的轻量气泡 */
  function buildMarkerPopover(pop) {
    const m = pop.marker;
    const isImplicit = m.category === 'implicit_break';
    const catMeta = MARKER_CATEGORIES[m.category] || { label: '标志词', tone: 'blue' };
    const targetKey = `marker:${passageId}:${pop.matId}:${pop.blockId}:${m.id}`;
    const excerpt = isImplicit
      ? `${m.afterText || ''} △ ${m.beforeText || ''}`.trim()
      : (m.context || m.term);
    const conclusion = isImplicit
      ? `补出「${m.impliedWord}」（${m.logicType}）${m.reason ? `：${m.reason}` : ''}`
      : `${catMeta.label}「${m.term}」：${m.note || '承担句内结构切分或逻辑推进'}`;
    const aggTag = isImplicit ? `△ ${m.logicType || '隐性转折'}` : `${catMeta.label}·${m.term}`;

    return h(
      'div',
      {
        className: `v3-popover is-tone-${catMeta.tone}`,
        role: 'dialog',
        'data-testid': 'v3-marker-popover',
        onClick: (e) => e.stopPropagation(),
      },
      h(
        'div',
        { className: 'v3-pop-head' },
        h(
          'div',
          { className: 'v3-pop-title-row' },
          h('span', { className: `v3-pop-badge is-tone-${catMeta.tone}` }, isImplicit ? '△ 隐性断点' : catMeta.label),
          h('strong', { className: 'v3-pop-term' }, isImplicit ? `补「${m.impliedWord}」 · ${m.logicType}` : m.term)
        ),
        h('button', { type: 'button', className: 'v3-pop-close', 'aria-label': '关闭气泡', onClick: () => closePopover() }, '×')
      ),
      isImplicit
        ? h(
            'div',
            { className: 'v3-pop-body' },
            h('div', { className: 'v3-pop-row' }, h('span', { className: 'v3-pop-k' }, '译文补词'), h('span', { className: 'v3-pop-v' }, `${m.impliedWord}（${m.logicType}）`)),
            m.reason ? h('div', { className: 'v3-pop-row' }, h('span', { className: 'v3-pop-k' }, '上下文依据'), h('span', { className: 'v3-pop-v' }, m.reason)) : null
          )
        : h(
            'div',
            { className: 'v3-pop-body' },
            m.note ? h('div', { className: 'v3-pop-row' }, h('span', { className: 'v3-pop-k' }, '作用说明'), h('span', { className: 'v3-pop-v' }, m.note)) : null,
            m.context ? h('div', { className: 'v3-pop-row' }, h('span', { className: 'v3-pop-k' }, '上下文锚点'), h('span', { className: 'v3-pop-v' }, `「${m.context}」`)) : null
          ),
      buildBookmarkForm({
        category: 'marker',
        targetKey,
        materialId: pop.matId,
        blockId: pop.blockId,
        title: isImplicit ? `△ ${m.impliedWord}` : m.term,
        excerpt,
        conclusion,
        aggTag,
        defaultReason: isImplicit ? '漏看 △ 隐转' : '误判标志词',
      })
    );
  }

  /** 构建点击中心论点/分论点整句或句首徽章后弹出的轻量气泡（支持查看 note 与标不熟） */
  function buildSentencePopover(pop) {
    const ks = pop.keySentence;
    const blk = pop.block;
    const isMain = ks.role === 'main_thesis';
    const roleMeta = KEY_SENTENCE_ROLES[ks.role] || { label: '论点句', badge: '论点' };
    const toneCls = isMain ? 'green' : 'blue';
    const targetKey = `slice:${passageId}:${pop.matId}:${blk.id}:ks:${ks.id}`;
    const aggTag = isMain ? '中心论点' : '分论点';
    const conclusion = [roleMeta.label, ks.note ? `：${ks.note}` : (blk.summary ? `：${blk.summary}` : '')].join('');

    return h(
      'div',
      {
        className: `v3-popover is-tone-${toneCls}`,
        role: 'dialog',
        'data-testid': 'v3-sentence-popover',
        onClick: (e) => e.stopPropagation(),
      },
      h(
        'div',
        { className: 'v3-pop-head' },
        h(
          'div',
          { className: 'v3-pop-title-row' },
          h('span', { className: `v3-sent-badge ${isMain ? 'is-main-thesis' : 'is-sub-thesis'}` }, roleMeta.badge),
          h('strong', { className: 'v3-pop-term' }, roleMeta.label)
        ),
        h('button', { type: 'button', className: 'v3-pop-close', 'aria-label': '关闭气泡', onClick: () => closePopover() }, '×')
      ),
      h(
        'div',
        { className: 'v3-pop-body' },
        ks.note
          ? h('div', { className: 'v3-pop-row' }, h('span', { className: 'v3-pop-k' }, '论点作用'), h('span', { className: 'v3-pop-v' }, ks.note))
          : null,
        h('div', { className: 'v3-pop-row' }, h('span', { className: 'v3-pop-k' }, '论点原句'), h('span', { className: 'v3-pop-v' }, `「${ks.quote}」`))
      ),
      buildBookmarkForm({
        category: 'slice',
        targetKey,
        materialId: pop.matId,
        blockId: blk.id,
        title: `${roleMeta.label} · ${blk.title}`,
        excerpt: ks.quote,
        conclusion,
        aggTag,
        defaultReason: '漏切边界',
      })
    );
  }

  /** 构建切片/节点标不熟气泡 */
  function buildSlicePopover(pop) {
    const blk = pop.block;
    const targetKey = `slice:${passageId}:${pop.matId}:${blk.id}`;
    const aggTag = blk.stage || '切分边界';
    const conclusion = [blk.stage ? `【${blk.stage}】` : '', blk.summary || blk.title].filter(Boolean).join('');

    return h(
      'div',
      {
        className: 'v3-popover is-tone-green',
        role: 'dialog',
        'data-testid': 'v3-slice-popover',
        onClick: (e) => e.stopPropagation(),
      },
      h(
        'div',
        { className: 'v3-pop-head' },
        h(
          'div',
          { className: 'v3-pop-title-row' },
          h('span', { className: 'v3-pop-badge is-tone-green' }, '切分与逻辑弱点'),
          h('strong', { className: 'v3-pop-term' }, blk.title)
        ),
        h('button', { type: 'button', className: 'v3-pop-close', 'aria-label': '关闭气泡', onClick: () => closePopover() }, '×')
      ),
      h(
        'div',
        { className: 'v3-pop-body' },
        blk.summary ? h('div', { className: 'v3-pop-row' }, h('span', { className: 'v3-pop-k' }, '核心概括'), h('span', { className: 'v3-pop-v' }, blk.summary)) : null
      ),
      buildBookmarkForm({
        category: 'slice',
        targetKey,
        materialId: pop.matId,
        blockId: blk.id,
        title: blk.title,
        excerpt: (blk.text || '').slice(0, 36) || blk.title,
        conclusion,
        aggTag,
        defaultReason: '漏切边界',
      })
    );
  }

  /** 构建多材关系标不熟气泡 */
  function buildMultiOverviewPopover(overview) {
    const targetKey = `multi:${passageId}:overview`;
    const combo = overview.comboType && overview.comboType !== '其他多材' ? overview.comboType : '';
    const aggTag = combo ? `${combo}·${overview.relevance}` : (overview.relevance || '多材关系');
    const conclusion = [overview.summary, overview.examTip ? `答题抓手：${overview.examTip}` : ''].filter(Boolean).join(' ｜ ');

    return h(
      'div',
      {
        className: 'v3-popover is-tone-teal',
        role: 'dialog',
        'data-testid': 'v3-multi-popover',
        onClick: (e) => e.stopPropagation(),
      },
      h(
        'div',
        { className: 'v3-pop-head' },
        h(
          'div',
          { className: 'v3-pop-title-row' },
          h('span', { className: 'v3-pop-badge is-tone-teal' }, '多材关系弱点'),
          h('strong', { className: 'v3-pop-term' }, combo ? `${combo} · ${overview.relevance}` : (overview.relevance || '文本关联'))
        ),
        h('button', { type: 'button', className: 'v3-pop-close', 'aria-label': '关闭气泡', onClick: () => closePopover() }, '×')
      ),
      buildBookmarkForm({
        category: 'multi',
        targetKey,
        title: combo ? `${passageTitle}（${combo}）` : passageTitle,
        excerpt: overview.summary || passageTitle,
        conclusion,
        aggTag,
        defaultReason: '多材关系看偏',
      })
    );
  }

  function flashElement(el) {
    if (!el?.classList) return;
    el.classList.remove('is-flash-focus');
    void el.offsetWidth;
    el.classList.add('is-flash-focus');
    setTimeout(() => el.classList?.remove('is-flash-focus'), 950);
  }

  function syncActiveBlockDom() {
    container.querySelectorAll('[data-v3-block-key]').forEach((el) => {
      el.classList.toggle('is-active', Boolean(activeBlockKey) && el.dataset.v3BlockKey === activeBlockKey);
    });
  }

  function focusBlock(matId, blockId) {
    activeBlockKey = `${matId}:${blockId}`;
    // 若在多材料页签模式下目标位于另一则材料，自动切页签后高亮
    if (analysisV3.genre === 'multi') {
      const targetMatIdx = (analysisV3.materials || []).findIndex((m) => m.id === matId);
      if (targetMatIdx >= 0 && targetMatIdx !== activeMultiTabIdx) {
        activeMultiTabIdx = targetMatIdx;
        draw();
      }
    }
    syncActiveBlockDom();
    // 无论目标材料卡片当前在「原文」还是「链路 / 网图」，均直接定位并高亮对应切片或节点
    const targetEl =
      container.querySelector(`[data-testid="v3-slice-card"][data-v3-block-key="${activeBlockKey}"]`) ||
      container.querySelector(`[data-testid="v3-chain-node"][data-v3-block-key="${activeBlockKey}"]`) ||
      container.querySelector(`[data-testid="cn-graph-node"][data-v3-block-key="${activeBlockKey}"]`);
    if (targetEl?.scrollIntoView) targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    flashElement(targetEl);
  }

  /** 顶部按需标注过滤栏（仅渲染当前文章实际存在的类别）+ 一键「全部隐藏 / 恢复标注」+ 展开全部译文开关 */
  function buildFilterToolbar() {
    const pendingCount = countPendingBookmarks();
    const hasAvailableCats = availableMarkerCats.length > 0;
    const activeAvailable = availableMarkerCats.filter((k) => activeMarkerCats.has(k));
    const hasAnyActive = activeAvailable.length > 0;

    if (!hasAvailableCats && !hasAnyTranslation && typeof onOpenBookmarks !== 'function') {
      return null;
    }

    const pillsGroup = hasAvailableCats
      ? h(
          'div',
          { className: 'v3-marker-pills', role: 'group', 'aria-label': '标志词与隐性断点过滤' },
          ...availableMarkerCats.map((catKey) => {
            const cat = MARKER_CATEGORIES[catKey];
            if (!cat) return null;
            const on = activeMarkerCats.has(cat.key);
            return h(
              'button',
              {
                type: 'button',
                className: `v3-mk-pill is-tone-${cat.tone}${on ? ' is-on' : ''}`,
                'aria-pressed': String(on),
                'data-testid': `v3-mk-filter-${cat.key}`,
                onClick: () => {
                  if (activeMarkerCats.has(cat.key)) {
                    activeMarkerCats.delete(cat.key);
                    if (cat.key === 'thesis_tone' && activePopover?.kind === 'sentence') {
                      activePopover = null;
                    }
                  } else {
                    activeMarkerCats.add(cat.key);
                  }
                  draw();
                },
              },
              h('i', { className: `v3-mk-dot is-tone-${cat.tone}` }),
              cat.label
            );
          }),
          h(
            'button',
            {
              type: 'button',
              className: `v3-mk-all-toggle${hasAnyActive ? '' : ' is-hidden-all'}`,
              'data-testid': 'v3-toggle-all-markers',
              onClick: () => {
                const curActive = availableMarkerCats.filter((k) => activeMarkerCats.has(k));
                if (curActive.length > 0) {
                  savedMarkerCats = new Set(curActive);
                  activeMarkerCats.clear();
                  if (activePopover?.kind === 'marker' || activePopover?.kind === 'sentence') {
                    activePopover = null;
                  }
                } else {
                  const remembered = savedMarkerCats
                    ? availableMarkerCats.filter((k) => savedMarkerCats.has(k))
                    : [];
                  const toRestore = remembered.length > 0 ? remembered : availableMarkerCats;
                  activeMarkerCats.clear();
                  for (const k of toRestore) activeMarkerCats.add(k);
                }
                draw();
              },
            },
            hasAnyActive ? '全部隐藏' : '恢复标注'
          )
        )
      : null;

    return h(
      'div',
      { className: `v3-toolbar${hasAvailableCats ? '' : ' is-no-pills'}`, 'data-testid': 'v3-toolbar' },
      pillsGroup,
      h(
        'div',
        { className: 'v3-toolbar-right' },
        hasAnyTranslation
          ? h(
              'label',
              { className: 'v3-trans-switch', 'data-testid': 'v3-expand-all-trans' },
              h('input', {
                type: 'checkbox',
                checked: expandAllTrans,
                'data-testid': 'v3-expand-all-trans-input',
                onChange: (e) => {
                  expandAllTrans = Boolean(e.target.checked);
                  if (!expandAllTrans) expandedTransKeys.clear();
                  draw();
                },
              }),
              h('span', null, '展开全部译文')
            )
          : null,
        typeof onOpenBookmarks === 'function'
          ? h(
              'button',
              {
                type: 'button',
                className: 'btn btn-soft btn-sm v3-bm-jump-btn',
                'data-testid': 'v3-jump-bookmarks',
                onClick: () => onOpenBookmarks(),
              },
              `★ 不熟汇总${pendingCount > 0 ? ` (${pendingCount})` : ''}`
            )
          : null
      )
    );
  }

  /** 渲染单张材料卡片（头部含体裁静态徽章 + [ 原文 | 链路/网图 ] 切换器，内容区原地单视图渲染） */
  function buildUnitCard(unit, { isMulti = false, matIdx = 0 } = {}) {
    const matId = unit.id || `m${matIdx + 1}`;
    const blocks = repairBlockBoundaryPunctuation(Array.isArray(unit.blocks) ? unit.blocks : []);
    const edges = Array.isArray(unit.edges) ? unit.edges : [];
    const edgeByFromTo = new Map(edges.map((e) => [`${e.from}->${e.to}`, e.relation]));
    const edgeByFrom = new Map();
    for (const e of edges) {
      if (!edgeByFrom.has(e.from)) edgeByFrom.set(e.from, e);
    }
    const curMode = getUnitViewMode(matId);
    const diagramLabel = unit.layout === 'graph' ? '网图' : '链路';
    const genreLabel = GENRE_LABELS[unit.genre] || '文言';
    const argLabel = unit.argType ? ARG_TYPE_LABELS[unit.argType] : '';

    // 卡片头部标题（子材料保留「材料一 · 」前缀并清洗其后篇名的作者/朝代/年份）
    const defaultMatPrefix = `材料${['一', '二', '三', '四'][matIdx] || (matIdx + 1)}`;
    const cleanLabel = formatMaterialLabel(unit.label || defaultMatPrefix, defaultMatPrefix);
    const cleanTitle = stripAuthorAndEra(unit.title || '');
    const cardHeading = isMulti
      ? (cleanTitle && !cleanLabel.includes(cleanTitle) ? `${cleanLabel} · ${cleanTitle}` : cleanLabel)
      : (curMode === 'text' ? '原文切片精读' : (unit.layout === 'graph' ? '结构网图' : '行文脉络链'));

    // 紧凑两段式切换器：[ 原文 | 链路 ] 或 [ 原文 | 网图 ]
    const viewToggle = h(
      'div',
      {
        className: 'v3-view-seg',
        role: 'tablist',
        'aria-label': `切换${cardHeading}视图`,
        'data-testid': 'v3-view-seg',
        dataset: { matId },
      },
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          className: `v3-view-seg-btn${curMode === 'text' ? ' is-on' : ''}`,
          'aria-selected': String(curMode === 'text'),
          'data-testid': 'v3-view-tab-text',
          dataset: { matId, mode: 'text' },
          onClick: () => {
            if (curMode === 'text') return;
            unitViewModes.set(matId, 'text');
            draw();
          },
        },
        '原文'
      ),
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          className: `v3-view-seg-btn${curMode === 'diagram' ? ' is-on' : ''}`,
          'aria-selected': String(curMode === 'diagram'),
          'data-testid': 'v3-view-tab-diagram',
          dataset: { matId, mode: 'diagram' },
          onClick: () => {
            if (curMode === 'diagram') return;
            unitViewModes.set(matId, 'diagram');
            if (activePopover?.matId === matId && (activePopover.kind === 'marker' || activePopover.kind === 'sentence')) {
              activePopover = null;
            }
            draw();
          },
        },
        diagramLabel
      )
    );

    const cardHeader = h(
      'header',
      { className: 'v3-unit-card-head', 'data-testid': 'v3-unit-card-head' },
      h(
        'div',
        { className: 'v3-unit-head-left' },
        h('strong', { className: 'v3-unit-heading' }, cardHeading),
        h('span', { className: 'v3-genre-badge', 'data-testid': 'v3-genre-badge' }, genreLabel),
        argLabel ? h('span', { className: 'v3-arg-badge' }, argLabel) : null
      ),
      h('div', { className: 'v3-unit-head-right' }, viewToggle)
    );

    // 奏疏体裁轻量语境条（常驻紧凑展示，不随视图切换丢失）
    const memorialBar = unit.genre === 'memorial' && unit.memorialContext && (unit.memorialContext.target || unit.memorialContext.strategy)
      ? h(
          'div',
          { className: 'v3-memorial-bar', 'data-testid': 'v3-memorial-bar' },
          unit.memorialContext.target
            ? h('span', { className: 'v3-mem-item' }, h('strong', null, '进谏对象：'), unit.memorialContext.target)
            : null,
          unit.memorialContext.target && unit.memorialContext.strategy ? h('span', { className: 'v3-mem-sep' }, '＋') : null,
          unit.memorialContext.strategy
            ? h('span', { className: 'v3-mem-item' }, h('strong', null, '劝谏策略：'), unit.memorialContext.strategy)
            : null
        )
      : null;

    // 底部单篇 examTip（常驻紧凑展示，不随视图切换丢失）
    const examTipEl = unit.examTip
      ? h('div', { className: 'v3-exam-tip', 'data-testid': 'v3-exam-tip' }, h('strong', null, '答题抓手：'), unit.examTip)
      : null;

    let bodyView;
    if (curMode === 'text') {
      // ---------- 视图 A：原文切片精读 ----------
      const renderInlineTokens = (tokens, bKey, blk) =>
        tokens.map((seg) => {
          if (seg.type === 'text') return seg.text;
          if (seg.type === 'implicit_break') {
            const mk = seg.marker;
            const mkKey = `marker:${passageId}:${matId}:${blk.id}:${mk.id}`;
            const starred = Boolean(findByTarget(mkKey));
            return h(
              'button',
              {
                type: 'button',
                className: `v3-implicit-break${starred ? ' is-starred' : ''}`,
                'data-testid': 'v3-implicit-break',
                title: `隐性断点：译文补「${mk.impliedWord}」（${mk.logicType}）`,
                onClick: (e) => {
                  e.stopPropagation();
                  activePopover = { kind: 'marker', blockKey: bKey, matId, blockId: blk.id, marker: mk };
                  draw();
                },
              },
              '△'
            );
          }
          const mk = seg.marker;
          const tone = MARKER_CATEGORIES[mk.category]?.tone || 'blue';
          const mkKey = `marker:${passageId}:${matId}:${blk.id}:${mk.id}`;
          const starred = Boolean(findByTarget(mkKey));
          return h(
            'button',
            {
              type: 'button',
              className: `v3-mk-span is-tone-${tone}${starred ? ' is-starred' : ''}`,
              'data-testid': 'v3-mk-span',
              dataset: { category: mk.category },
              title: mk.note || MARKER_CATEGORIES[mk.category]?.label || '',
              onClick: (e) => {
                e.stopPropagation();
                activePopover = { kind: 'marker', blockKey: bKey, matId, blockId: blk.id, marker: mk };
                draw();
              },
            },
            seg.text
          );
        });

      const sliceCards = blocks.map((blk, idx) => {
        const bKey = `${matId}:${blk.id}`;
        const sliceTargetKey = `slice:${passageId}:${matId}:${blk.id}`;
        const isSliceBookmarked = Boolean(findByTarget(sliceTargetKey));
        const hasTrans = Boolean(blk.translation);
        const transOpen = expandAllTrans || expandedTransKeys.has(bKey);
        const effectiveKeySentences = resolveEffectiveKeySentences(blk);
        const showThesis = activeMarkerCats.has('thesis_tone');
        const layeredSegs = buildLayeredAnnotatedSegments(
          blk.text,
          effectiveKeySentences,
          blk.markers,
          { showThesisSentences: showThesis, activeCategories: activeMarkerCats }
        );
        const toneCls = stageToneClass(blk.stage);

        const showSlicePop = activePopover?.kind === 'slice' && activePopover.anchorKey === bKey;
        const activeMarkerPop = activePopover?.kind === 'marker' && activePopover.blockKey === bKey ? activePopover : null;
        const activeSentencePop = activePopover?.kind === 'sentence' && activePopover.blockKey === bKey ? activePopover : null;

        return h(
          'article',
          {
            className: `v3-slice-card ${toneCls}${activeBlockKey === bKey ? ' is-active' : ''}`,
            'data-testid': 'v3-slice-card',
            dataset: { v3BlockKey: bKey, matId, blockId: blk.id },
            onClick: () => focusBlock(matId, blk.id),
          },
          h(
            'header',
            { className: 'v3-slice-head' },
            h(
              'div',
              { className: 'v3-slice-title-wrap' },
              h('span', { className: 'v3-slice-idx' }, blk.title || `块${idx + 1}`),
              blk.stage ? h('span', { className: `v3-stage-tag ${toneCls}` }, blk.stage) : null,
              blk.crossRef
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'v3-crossref-badge',
                      'data-testid': 'v3-crossref-badge',
                      title: '点击高亮对应材料切片或节点',
                      onClick: (e) => {
                        e.stopPropagation();
                        focusBlock(blk.crossRef.targetMaterialId, blk.crossRef.targetBlockId);
                      },
                    },
                    `↳ ${blk.crossRef.label}`
                  )
                : null
            ),
            h(
              'div',
              { className: 'v3-slice-actions' },
              hasTrans
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: `v3-trans-btn${transOpen ? ' is-on' : ''}`,
                      'data-testid': 'v3-trans-toggle',
                      onClick: (e) => {
                        e.stopPropagation();
                        if (transOpen) {
                          expandedTransKeys.delete(bKey);
                          if (expandAllTrans) expandAllTrans = false;
                        } else {
                          expandedTransKeys.add(bKey);
                        }
                        draw();
                      },
                    },
                    transOpen ? '收起译文 ▴' : '看译文 ▾'
                  )
                : null,
              h(
                'button',
                {
                  type: 'button',
                  className: `v3-star-btn${isSliceBookmarked ? ' is-starred' : ''}`,
                  'aria-label': isSliceBookmarked ? '已标不熟，点击编辑' : '标记此切片不熟',
                  'data-testid': 'v3-slice-star',
                  onClick: (e) => {
                    e.stopPropagation();
                    activePopover = showSlicePop ? null : { kind: 'slice', anchorKey: bKey, matId, block: blk };
                    draw();
                  },
                },
                isSliceBookmarked ? '★' : '☆'
              )
            )
          ),
          h(
            'p',
            { className: 'v3-slice-text', 'data-testid': 'v3-slice-text' },
            ...layeredSegs.flatMap((layerSeg) => {
              if (layerSeg.type !== 'sentence_highlight') {
                return renderInlineTokens(layerSeg.children || [], bKey, blk);
              }
              const ks = layerSeg.keySentence;
              const isMain = layerSeg.role === 'main_thesis';
              const roleCls = isMain ? 'is-main-thesis' : 'is-sub-thesis';
              const badgeLabel = KEY_SENTENCE_ROLES[layerSeg.role]?.badge || '论点';
              const openSentencePop = (e) => {
                e.stopPropagation();
                activePopover = { kind: 'sentence', blockKey: bKey, matId, block: blk, keySentence: ks };
                draw();
                focusBlock(matId, blk.id);
              };
              return [
                h(
                  'span',
                  {
                    className: `v3-sent-hl ${roleCls}`,
                    'data-testid': 'v3-sent-hl',
                    dataset: { role: layerSeg.role },
                    title: ks.note || KEY_SENTENCE_ROLES[layerSeg.role]?.label || '',
                    onClick: openSentencePop,
                  },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: `v3-sent-badge ${roleCls}`,
                      'data-testid': 'v3-sent-badge',
                      title: `${KEY_SENTENCE_ROLES[layerSeg.role]?.label || '论点句'}${ks.note ? `：${ks.note}` : ''}`,
                      onClick: openSentencePop,
                    },
                    badgeLabel
                  ),
                  ...renderInlineTokens(layerSeg.children || [], bKey, blk)
                ),
              ];
            })
          ),
          hasTrans && transOpen
            ? h(
                'div',
                { className: 'v3-trans-box', 'data-testid': 'v3-trans-box' },
                h('span', { className: 'v3-trans-tag' }, '白话译文'),
                h('span', null, blk.translation)
              )
            : null,
          showSlicePop ? buildSlicePopover(activePopover) : null,
          activeSentencePop ? buildSentencePopover(activeSentencePop) : null,
          activeMarkerPop ? buildMarkerPopover(activeMarkerPop) : null
        );
      });

      bodyView = h('div', { className: 'v3-slice-list', 'data-testid': 'v3-prose-pane' }, ...sliceCards);
    } else if (unit.layout === 'graph') {
      // ---------- 视图 B1：结构网图（graph） ----------
      const graphData = buildV3GraphData(unit);
      const graphHtml = graphData
        ? renderClassicalKnowledgeGraphHtml(graphData, unit.argType || graphData.layout || 'total_parallel')
        : '';
      const graphHost = h('div', {
        className: 'cn-kg-graph-host v3-graph-host',
        'data-testid': 'v3-graph-view',
        html: graphHtml,
        onClick: (e) => {
          const starEl = e.target?.closest?.('[data-testid="v3-graph-star"]');
          if (starEl) {
            e.stopPropagation();
            const blkId = starEl.dataset.blockId;
            const targetBlk = blocks.find((b) => b.id === blkId);
            if (targetBlk) {
              const bKey = `${matId}:${targetBlk.id}`;
              const isSame = activePopover?.kind === 'slice' && activePopover.anchorKey === bKey;
              activePopover = isSame ? null : { kind: 'slice', anchorKey: bKey, matId, block: targetBlk };
              draw();
            }
            return;
          }
          const nodeEl = e.target?.closest?.('[data-testid="cn-graph-node"]');
          if (!nodeEl) return;
          const bId = nodeEl.dataset.nodeId;
          const matchedBlk = blocks.find((b) => b.id === bId)
            || blocks.find((b) => b.paraIdx + 1 === Number(nodeEl.dataset.paraIndex));
          if (matchedBlk) {
            focusBlock(matId, matchedBlk.id);
          }
        },
      });
      // 为网图节点挂载 data-v3-block-key 与 ☆/★ 按钮（与原文切片不熟标记双向同步）
      graphHost.querySelectorAll?.('[data-testid="cn-graph-node"]').forEach((ndEl) => {
        const bId = ndEl.dataset.nodeId;
        const matchedBlk = blocks.find((b) => b.id === bId)
          || blocks.find((b) => b.paraIdx + 1 === Number(ndEl.dataset.paraIndex));
        if (!matchedBlk) return;
        const bKey = `${matId}:${matchedBlk.id}`;
        ndEl.dataset.v3BlockKey = bKey;
        ndEl.classList.toggle('is-active', activeBlockKey === bKey);
        const isStarred = Boolean(findByTarget(`slice:${passageId}:${matId}:${matchedBlk.id}`));
        const starSpan = h(
          'span',
          {
            role: 'button',
            tabIndex: '0',
            className: `v3-star-btn v3-graph-star${isStarred ? ' is-starred' : ''}`,
            'data-testid': 'v3-graph-star',
            dataset: { blockId: matchedBlk.id },
            title: isStarred ? '已标不熟，点击编辑' : '标记此节点不熟',
          },
          isStarred ? '★' : '☆'
        );
        ndEl.appendChild(starSpan);
      });
      const activeGraphPop = activePopover?.kind === 'slice' && activePopover.matId === matId ? activePopover : null;
      bodyView = h(
        'div',
        { className: 'v3-diagram-pane', 'data-testid': 'v3-flow-pane' },
        graphHost,
        activeGraphPop ? h('div', { className: 'v3-graph-pop-slot' }, buildSlicePopover(activeGraphPop)) : null
      );
    } else {
      // ---------- 视图 B2：简洁纵向链路（chain · 紧凑 2 行瘦身版，一屏清晰呈现 ~5 步主干） ----------
      const PIVOT_EDGE_RELATIONS = new Set([
        '转折应对', '因果达成', '先破后立', '正反对照', '由景入议', '衬托对比',
      ]);
      const KEY_CHAIN_STAGES = new Set([
        '核心冲突', '转折应对', '总论点', '分论点', '驳斥俗见', '正反对比', '归结主旨', '生议', '摆弊献策',
      ]);
      const SHORT_EDGE_STAGE_MAP = {
        背景起因: '背景',
        结局评价: '结局',
        破题陈情: '陈情',
        恳切收束: '收束',
        归结主旨: '归结',
      };

      const chainItems = [];
      let prevShownEdgeRel = '';

      blocks.forEach((blk, idx) => {
        const bKey = `${matId}:${blk.id}`;
        const isStarred = Boolean(findByTarget(`slice:${passageId}:${matId}:${blk.id}`));
        const toneCls = stageToneClass(blk.stage);
        const showNodePop = activePopover?.kind === 'slice' && activePopover.anchorKey === bKey;
        const isEndpoint = idx === 0 || idx === blocks.length - 1;

        // 仅首尾节点或关键节点展示极简淡灰阶段微标；若上方箭头已标相同关系词则不再重复显示
        let stageText = '';
        if (blk.stage && blk.stage !== prevShownEdgeRel) {
          if (isEndpoint) {
            stageText = SHORT_EDGE_STAGE_MAP[blk.stage] || blk.stage;
          } else if (KEY_CHAIN_STAGES.has(blk.stage)) {
            stageText = blk.stage;
          }
        }

        const coreTrait = Array.isArray(blk.traits) && blk.traits.length ? String(blk.traits[0]).trim() : '';

        chainItems.push(
          h(
            'div',
            {
              className: `v3-chain-node ${toneCls}${activeBlockKey === bKey ? ' is-active' : ''}`,
              'data-testid': 'v3-chain-node',
              dataset: { v3BlockKey: bKey, matId, blockId: blk.id },
              onClick: () => focusBlock(matId, blk.id),
            },
            // 第一行：左侧粗体「序号. 标题」，右侧极简淡灰阶段微标 + 可选 ↳ 呼应轻链接 + ☆/★
            h(
              'div',
              { className: 'v3-chain-row-1' },
              h('strong', { className: 'v3-chain-title' }, blk.title || `${idx + 1}. 块${idx + 1}`),
              h(
                'div',
                { className: 'v3-chain-row-1-right' },
                stageText
                  ? h('span', { className: 'v3-chain-stage-text', 'data-testid': 'v3-chain-stage' }, stageText)
                  : null,
                blk.crossRef
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'v3-chain-crossref-link',
                        'data-testid': 'v3-crossref-badge',
                        onClick: (e) => {
                          e.stopPropagation();
                          focusBlock(blk.crossRef.targetMaterialId, blk.crossRef.targetBlockId);
                        },
                      },
                      `↳ ${blk.crossRef.label}`
                    )
                  : null,
                h(
                  'button',
                  {
                    type: 'button',
                    className: `v3-star-btn${isStarred ? ' is-starred' : ''} v3-chain-star-btn`,
                    'data-testid': 'v3-chain-star',
                    'aria-label': isStarred ? '已标不熟，点击编辑' : '标记此节点不熟',
                    onClick: (e) => {
                      e.stopPropagation();
                      activePopover = showNodePop ? null : { kind: 'slice', anchorKey: bKey, matId, block: blk };
                      draw();
                    },
                  },
                  isStarred ? '★' : '☆'
                )
              )
            ),
            // 第二行：一句话概括 + 末尾淡色小字轻附最多 1 个最核心品质词（纯文字 · 分隔）
            blk.summary || coreTrait
              ? h(
                  'div',
                  { className: 'v3-chain-row-2' },
                  blk.summary ? h('span', { className: 'v3-chain-summary' }, blk.summary) : null,
                  coreTrait
                    ? h('span', { className: 'v3-chain-trait-text', 'data-testid': 'v3-chain-trait' }, `${blk.summary ? ' · ' : ''}${coreTrait}`)
                    : null
                )
              : null,
            showNodePop ? buildSlicePopover(activePopover) : null
          )
        );

        if (idx < blocks.length - 1) {
          const nextBlk = blocks[idx + 1];
          const rel = edgeByFromTo.get(`${blk.id}->${nextBlk.id}`) || edgeByFrom.get(blk.id)?.relation || '顺承推进';
          const showRelText = PIVOT_EDGE_RELATIONS.has(rel);
          prevShownEdgeRel = showRelText ? rel : '';
          chainItems.push(
            h(
              'div',
              { className: 'v3-chain-arrow', 'data-testid': 'v3-chain-arrow' },
              h('span', { className: 'v3-chain-arrowhead', 'aria-hidden': 'true' }, '↓'),
              showRelText
                ? h('span', { className: 'v3-chain-rel-text', 'data-testid': 'v3-chain-rel-text' }, rel)
                : null
            )
          );
        }
      });

      bodyView = h(
        'div',
        { className: 'v3-diagram-pane', 'data-testid': 'v3-flow-pane' },
        h('div', { className: 'v3-chain-list', 'data-testid': 'v3-chain-view' }, ...chainItems)
      );
    }

    return h(
      'section',
      {
        className: `cn-kg-pane v3-unit-card${isMulti ? ' is-multi-unit' : ''}`,
        'data-testid': 'v3-unit-card',
        dataset: { matId, viewMode: curMode },
      },
      cardHeader,
      memorialBar,
      bodyView,
      examTipEl
    );
  }

  function draw() {
    clear(container);

    if (analysisV3.genre === 'multi') {
      const ov = analysisV3.multiOverview || {};
      const mats = Array.isArray(analysisV3.materials) ? analysisV3.materials : [];
      const ovTargetKey = `multi:${passageId}:overview`;
      const isOvStarred = Boolean(findByTarget(ovTargetKey));
      const showOvPop = activePopover?.kind === 'multi';

      // 顶部「双/多文本关系一句话卡」（comboType 为泛称「其他多材」时省略不渲染）
      const showComboBadge = Boolean(ov.comboType && ov.comboType !== '其他多材');
      const overviewCard = h(
        'section',
        { className: 'v3-multi-overview', 'data-testid': 'v3-multi-overview' },
        h(
          'div',
          { className: 'v3-multi-ov-head' },
          h(
            'div',
            { className: 'v3-multi-ov-badges' },
            showComboBadge ? h('span', { className: 'v3-combo-badge', 'data-testid': 'v3-combo-badge' }, ov.comboType) : null,
            h('span', { className: `v3-rel-badge ${relevanceBadgeClass(ov.relevance)}`, 'data-testid': 'v3-rel-badge' }, ov.relevance || '局部呼应')
          ),
          h(
            'button',
            {
              type: 'button',
              className: `v3-star-btn${isOvStarred ? ' is-starred' : ''}`,
              'data-testid': 'v3-multi-star',
              'aria-label': isOvStarred ? '已标多材关系弱点' : '标记多材关系不熟',
              onClick: (e) => {
                e.stopPropagation();
                activePopover = showOvPop ? null : { kind: 'multi' };
                draw();
              },
            },
            isOvStarred ? '★' : '☆'
          )
        ),
        ov.summary
          ? h('p', { className: 'v3-multi-ov-summary', 'data-testid': 'v3-multi-ov-summary' }, ov.summary)
          : null,
        Array.isArray(ov.comparisons) && ov.comparisons.length
          ? h(
              'div',
              { className: 'v3-multi-comps' },
              ...ov.comparisons.map((row) =>
                h(
                  'div',
                  { className: 'v3-multi-comp-row' },
                  h('span', { className: 'v3-multi-comp-dim' }, row.dimension),
                  h('span', { className: 'v3-multi-comp-det' }, row.detail)
                )
              )
            )
          : null,
        ov.examTip
          ? h('div', { className: 'v3-exam-tip is-multi' }, h('strong', null, '简答抓手：'), ov.examTip)
          : null,
        showOvPop ? buildMultiOverviewPopover(ov) : null
      );

      // 材料页签条（3则始终显示；2则仅在窄屏/iPad竖屏下通过 CSS 显示）
      const forceTabs = mats.length >= 3;
      const tabBar = h(
        'div',
        {
          className: `v3-multi-tabs${forceTabs ? ' is-always' : ' is-narrow-only'}`,
          role: 'tablist',
          'data-testid': 'v3-multi-tabs',
        },
        ...mats.map((m, idx) => {
          const defPrefix = `材料${['一', '二', '三', '四'][idx] || (idx + 1)}`;
          const cLbl = formatMaterialLabel(m.label || defPrefix, defPrefix);
          const cTit = stripAuthorAndEra(m.title || '');
          const tabTitle = cTit && !cLbl.includes(cTit) ? `${cLbl} · ${cTit}` : cLbl;
          return h(
            'button',
            {
              type: 'button',
              role: 'tab',
              className: `v3-multi-tab${idx === activeMultiTabIdx ? ' is-on' : ''}`,
              'aria-selected': String(idx === activeMultiTabIdx),
              onClick: () => {
                activeMultiTabIdx = idx;
                draw();
              },
            },
            tabTitle,
            h('span', { className: 'v3-multi-tab-genre' }, GENRE_LABELS[m.genre] || '')
          );
        })
      );

      const multiGrid = h(
        'div',
        {
          className: `v3-multi-grid${forceTabs ? ' is-tabbed' : ' is-2col'}`,
          'data-testid': 'v3-multi-grid',
        },
        ...mats.map((m, idx) =>
          h(
            'div',
            {
              className: `v3-multi-col${idx === activeMultiTabIdx ? ' is-tab-active' : ''}`,
              'data-testid': 'v3-multi-col',
              dataset: { matId: m.id, matIdx: String(idx) },
            },
            buildUnitCard(m, { isMulti: true, matIdx: idx })
          )
        )
      );

      container.appendChild(overviewCard);
      const multiToolbar = buildFilterToolbar();
      if (multiToolbar) container.appendChild(multiToolbar);
      container.appendChild(tabBar);
      container.appendChild(multiGrid);
      syncActiveBlockDom();
      return;
    }

    // 单篇 V3：单卡片内 [ 原文 | 链路/网图 ] 原地切换
    const singleToolbar = buildFilterToolbar();
    if (singleToolbar) container.appendChild(singleToolbar);
    container.appendChild(buildUnitCard(analysisV3, { isMulti: false, matIdx: 0 }));
    syncActiveBlockDom();
  }

  draw();
}

/**
 * 渲染「不熟标记汇总」页（与「精读台」「词句卡」并列；严禁整篇“不熟篇目”标签）
 */
export function renderClassicalBookmarksView({
  container,
  passages = [],
  onJumpToPassage,
}) {
  let activeCat = 'marker'; // 'marker' | 'slice' | 'multi'
  let maskConclusion = false;
  let activeTagFilter = '';
  const revealedIds = new Set();
  const passageMap = new Map(
    (Array.isArray(passages) ? passages : []).filter((p) => p && p.id).map((p) => [p.id, p])
  );

  const resolveBookmarkPassageTitle = (item) => {
    const matched = item?.passageId ? passageMap.get(item.passageId) : null;
    if (matched) {
      return formatClassicalDisplayTitle(matched, item.passageTitle || '');
    }
    return stripAuthorAndEra(item?.passageTitle || '');
  };

  const formatSourceCitation = (title) => {
    const s = String(title || '').trim();
    if (!s) return '';
    if (s.includes('《') || s.includes(' ＋ ')) return `出自 ${s}`;
    return `出自《${s.replace(/^[《〈]+|[》〉]+$/g, '')}》`;
  };

  function draw() {
    clear(container);
    const allBookmarks = loadClassicalBookmarks();
    const { total, byCategory, topTags } = aggregateBookmarks(allBookmarks);
    const listRaw = byCategory[activeCat] || [];
    const visibleList = activeTagFilter
      ? listRaw.filter((b) => (b.aggTag || b.reason || BOOKMARK_CATEGORIES[b.category]) === activeTagFilter)
      : listRaw;

    // 顶部聚合统计 + 遮挡结论 + 复制为 Markdown
    const headerBar = h(
      'section',
      { className: 'v3-bm-header card', 'data-testid': 'v3-bm-header' },
      h(
        'div',
        { className: 'v3-bm-head-top' },
        h(
          'div',
          { className: 'v3-bm-summary-meta' },
          h('strong', { className: 'v3-bm-total', 'data-testid': 'v3-bm-total' }, `待复习不熟标记：${total} 项`),
          h('span', { className: 'muted', style: { fontSize: '12.5px' } }, '仅聚焦句内标志词/△断点、切分逻辑与多材关系三类薄弱点')
        ),
        h(
          'div',
          { className: 'v3-bm-head-actions' },
          h(
            'label',
            { className: 'v3-trans-switch', 'data-testid': 'cn-bm-mask-toggle' },
            h('input', {
              type: 'checkbox',
              checked: maskConclusion,
              'data-testid': 'cn-bm-mask-input',
              onChange: (e) => {
                maskConclusion = Boolean(e.target.checked);
                revealedIds.clear();
                draw();
              },
            }),
            h('span', null, '遮挡结论')
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              'data-testid': 'cn-bm-copy-md',
              onClick: async () => {
                const md = exportBookmarksToMarkdown(allBookmarks, passageMap);
                try {
                  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                    await navigator.clipboard.writeText(md);
                    toast(`已复制 ${total} 项不熟汇总为 Markdown`, 'ok', 2800);
                  } else {
                    toast('当前环境不支持剪贴板，已生成 Markdown', 'info', 2600);
                  }
                } catch {
                  toast('复制失败，请检查浏览器剪贴板权限', 'err');
                }
              },
            },
            '复制为 Markdown'
          )
        )
      ),
      topTags.length
        ? h(
            'div',
            { className: 'v3-bm-top-tags', 'data-testid': 'v3-bm-top-tags' },
            h('span', { className: 'v3-bm-tags-label' }, '高频弱点：'),
            ...topTags.map((tg) =>
              h(
                'button',
                {
                  type: 'button',
                  className: `v3-bm-tag-pill${activeTagFilter === tg.label ? ' is-on' : ''}`,
                  onClick: () => {
                    activeTagFilter = activeTagFilter === tg.label ? '' : tg.label;
                    draw();
                  },
                },
                `${tg.label} ×${tg.count}`
              )
            ),
            activeTagFilter
              ? h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { activeTagFilter = ''; draw(); } }, '清除筛选')
              : null
          )
        : null
    );

    // 严格仅设 3 个细粒度页签（绝不含整篇“不熟篇目”）
    const tabBar = h(
      'nav',
      { className: 'v3-bm-tabs', role: 'tablist', 'aria-label': '不熟标记分类', 'data-testid': 'v3-bm-tabs' },
      ...Object.entries(BOOKMARK_CATEGORIES).map(([catKey, label]) => {
        const cnt = (byCategory[catKey] || []).length;
        return h(
          'button',
          {
            type: 'button',
            role: 'tab',
            className: `v3-bm-tab${activeCat === catKey ? ' is-on' : ''}`,
            'aria-selected': String(activeCat === catKey),
            'data-testid': `cn-bm-tab-${catKey}`,
            onClick: () => {
              activeCat = catKey;
              activeTagFilter = '';
              draw();
            },
          },
          label,
          h('span', { className: 'v3-bm-tab-cnt' }, String(cnt))
        );
      })
    );

    const listWrap = h('div', { className: 'v3-bm-list stack', 'data-testid': 'v3-bm-list' });
    if (!visibleList.length) {
      listWrap.appendChild(
        h(
          'div',
          { className: 'card empty-card' },
          h('h3', { style: { marginBottom: '6px', fontSize: '15px' } }, `「${BOOKMARK_CATEGORIES[activeCat]}」暂无待复习标记`),
          h('p', { className: 'muted', style: { fontSize: '13px' } }, '在文言精读台点击标志词、△ 隐性断点、切片 ☆ 或多材关系卡 ☆ 即可随时记录薄弱点。')
        )
      );
    } else {
      for (const item of visibleList) {
        const isMasked = maskConclusion && !revealedIds.has(item.id);
        listWrap.appendChild(
          h(
            'article',
            { className: `card v3-bm-card${isMasked ? ' is-masked' : ''}`, 'data-testid': 'v3-bm-card' },
            h(
              'div',
              { className: 'v3-bm-card-top' },
              h(
                'div',
                { className: 'v3-bm-card-tags' },
                item.aggTag ? h('span', { className: 'qc-meta-pill is-green' }, item.aggTag) : null,
                item.reason ? h('span', { className: 'qc-meta-pill is-amber' }, item.reason) : null,
                (() => {
                  const displaySourceTitle = resolveBookmarkPassageTitle(item);
                  if (!displaySourceTitle) return null;
                  if (item.passageId && typeof onJumpToPassage === 'function') {
                    return h(
                      'button',
                      {
                        type: 'button',
                        className: 'link-btn v3-bm-source-link',
                        title: displaySourceTitle,
                        onClick: () => onJumpToPassage(item.passageId),
                      },
                      formatSourceCitation(displaySourceTitle)
                    );
                  }
                  return h('span', { className: 'muted v3-bm-source-text', title: displaySourceTitle }, displaySourceTitle);
                })()
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-soft btn-sm v3-bm-master-btn',
                  'data-testid': 'cn-bm-master-btn',
                  onClick: () => {
                    markClassicalBookmarkMastered(item.id, true);
                    toast('已移出待复习不熟汇总 ✓', 'ok', 2200);
                    draw();
                  },
                },
                '✓ 已掌握'
              )
            ),
            h('div', { className: 'v3-bm-excerpt' }, item.excerpt || item.title),
            item.conclusion
              ? h(
                  'div',
                  {
                    className: `v3-bm-conclusion${isMasked ? ' is-hidden-mask' : ''}`,
                    'data-testid': 'v3-bm-conclusion',
                    onClick: () => {
                      if (!maskConclusion) return;
                      if (revealedIds.has(item.id)) revealedIds.delete(item.id);
                      else revealedIds.add(item.id);
                      draw();
                    },
                  },
                  isMasked
                    ? h('span', { className: 'v3-bm-mask-hint' }, '结论已遮挡 · 点击此卡单独揭晓')
                    : h('span', null, h('strong', null, '结论：'), item.conclusion)
                )
              : null,
            item.note
              ? h('div', { className: 'v3-bm-note' }, `自注：${item.note}`)
              : null
          )
        );
      }
    }

    container.appendChild(
      h('div', { className: 'v3-bm-page stack', 'data-testid': 'cn-v3-bookmarks-view' }, headerBar, tabBar, listWrap)
    );
  }

  draw();
}

/**
 * 渲染「词句卡」并列子页（保留原有实词/虚词/活用/句式词句卡与 4 轮复习链路）
 */
export function renderClassicalVocabCardsView({
  container,
  points = [],
  onStartDrill,
}) {
  clear(container);
  const pending = points.filter((p) => !p.day0Done);
  const enrolled = points.filter((p) => p.day0Done);
  const catNames = { shici: '核心实词', xuci: '重点虚词', huoyong: '词类活用', syntax: '语法反转' };

  const hero = h(
    'section',
    { className: 'card v3-vocab-hero', 'data-testid': 'cn-v3-vocab-view' },
    h(
      'div',
      { className: 'v3-bm-head-top' },
      h(
        'div',
        null,
        h('strong', { className: 'v3-vocab-title' }, `核心词句卡（共 ${points.length} 张）`),
        h('div', { className: 'muted', style: { fontSize: '12.5px', marginTop: '3px' } }, `当天待快刷 ${pending.length} 张 · 已入 4 轮复习 ${enrolled.length} 张`)
      ),
      h(
        'div',
        { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
        points.length
          ? h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                onClick: () => onStartDrill?.(pending.length ? pending : points, pending.length === 0),
              },
              pending.length ? `当天快刷 (${pending.length})` : `自由抽背 (${points.length})`
            )
          : null,
        h('a', { href: '#/library/review?subject=chinese', className: 'btn btn-outline btn-sm' }, '去 4 轮复习（语文）')
      )
    )
  );

  const list = h('div', { className: 'v3-vocab-list' });
  if (!points.length) {
    list.appendChild(
      h('div', { className: 'card empty-card' }, h('h3', { style: { fontSize: '15px', marginBottom: '6px' } }, '暂无词句卡'), h('p', { className: 'muted', style: { fontSize: '13px' } }, '在「录入篇目」勾选「抽核心实词」即可沉淀实词/虚词/活用/句式词句卡。'))
    );
  } else {
    for (const pt of points.slice(0, 80)) {
      list.appendChild(
        h(
          'article',
          { className: 'card v3-vocab-card' },
          h(
            'div',
            { className: 'v3-bm-card-top' },
            h(
              'div',
              { className: 'v3-bm-card-tags' },
              h('strong', { className: 'v3-vocab-term' }, pt.term),
              h('span', { className: 'qc-meta-pill is-amber' }, catNames[pt.category] || '实词'),
              pt.passageTitle ? h('span', { className: 'muted', style: { fontSize: '12px' } }, pt.passageTitle) : null
            ),
            h('span', { className: `qc-meta-pill${pt.day0Done ? ' is-green' : ''}` }, pt.day0Done ? '已入 4 轮' : '待当天快刷')
          ),
          pt.sentence ? h('div', { className: 'v3-vocab-sent' }, pt.sentence) : null,
          h('div', { className: 'v3-vocab-mean' }, h('strong', null, '语境义：'), pt.meaning || '—'),
          pt.misconception ? h('div', { className: 'muted', style: { fontSize: '12px' } }, `易错点：${pt.misconception}`) : null
        )
      );
    }
  }

  container.appendChild(h('div', { className: 'stack' }, hero, list));
}
