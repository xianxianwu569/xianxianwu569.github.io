/**
 * 同类题「上下单列讲义」渲染引擎 + 专注练习弹窗
 * - 下拉菜单选择难度（一阶 · 母题巩固 / 二阶 · 变式提速 / 三阶 · 压轴综合）
 * - 按优先级排队（未过关优先 → 匹配度/相关度降序 → 年份较新优先）
 * - 一次一个级别呈现 3 道题，严格上下单列滚动阅读（不堆多列卡片）
 * - 三题做完可点击「换一组题」，并支持勾选题目直接 A4 打印（空白练习卷 / 含解析卷）
 */
import { h, clear } from '../../core/dom.js';
import { db } from '../../core/db.js';
import { getSubjectLabel } from '../../core/schema.js';
import { renderRichText } from '../../core/tex.js';
import {
  DIFFICULTY_TIERS,
  DRILL_ACTIONS,
  normalizeTier,
  getTierMeta,
  findSimilarPastPapers,
  getPassedPaperIds,
  markPastPaperPassed,
  savePastPaperToWrongBank,
} from '../../core/past-papers.js';
import {
  LADDER_LEVELS,
  getLadderMeta,
  bucketByLadder,
  createLadderState,
  remainingCount,
  totalCount,
  pickNext,
  markServed,
  advanceOnCorrect,
  nextOnWrong,
  findNextNonEmptyLevel,
  jumpToLevel,
  getClearedIds,
  markCleared,
} from '../../core/ladder.js';
import { loadWeaknessStats, getBoostSets } from '../../core/weakness-stats.js';
import { generateVariantViaApi } from '../../core/gemini.js';
import { openPastPapersPrintModal } from '../../core/print-engine.js';
import { toast } from '../../components/toast.js';

export const BATCH_SIZE = 3;

export function sortByPriority(entries, passedSet) {
  return [...entries].sort((a, b) => {
    const pA = a.paper || a;
    const pB = b.paper || b;
    const doneA = passedSet.has(pA.id) ? 1 : 0;
    const doneB = passedSet.has(pB.id) ? 1 : 0;
    if (doneA !== doneB) return doneA - doneB; // 未过关优先
    const scoreA = typeof a.score === 'number' ? a.score : 0;
    const scoreB = typeof b.score === 'number' ? b.score : 0;
    if (scoreB !== scoreA) return scoreB - scoreA; // 相关度高的优先
    return Number(pB.year || 0) - Number(pA.year || 0); // 年份新的优先
  });
}

function renderPhysicsRevealBody(p) {
  const mr = p.modelRole || {};
  const ps = p.processSplit || {};
  const tools = Array.isArray(p.toolSkeleton) ? p.toolSkeleton : [];
  const pits = Array.isArray(p.pitfalls) ? p.pitfalls : [];
  const wrap = h('div', { className: 'pp-phys-body' });

  if (mr.main || (mr.freeConditions || []).length) {
    wrap.appendChild(
      h(
        'div',
        { className: 'pp-phys-sec' },
        h('div', { className: 'pp-phys-sec-title' }, '① 模型识别与「白赚」条件'),
        mr.main ? h('div', { className: 'pp-phys-line', html: renderRichText(`**主角模型**：${mr.main}`) }) : null,
        (mr.supporting || []).length
          ? h('div', { className: 'pp-phys-line', html: renderRichText(`**配角 / 接口**：${mr.supporting.join(' ｜ ')}`) })
          : null,
        (mr.freeConditions || []).length
          ? h('ul', { className: 'pp-phys-ul' }, ...mr.freeConditions.map((c) => h('li', { html: renderRichText(c) })))
          : null
      )
    );
  }

  if (ps.lines || (ps.events || []).length || ps.graphRead) {
    wrap.appendChild(
      h(
        'div',
        { className: 'pp-phys-sec' },
        h('div', { className: 'pp-phys-sec-title' }, '② 审题切分 · 过程线与事件点'),
        ps.lines ? h('div', { className: 'pp-phys-line', html: renderRichText(`**过程线**：${ps.lines}`) }) : null,
        (ps.events || []).length
          ? h('ul', { className: 'pp-phys-ul' }, ...ps.events.map((ev) => h('li', { html: renderRichText(ev) })))
          : null,
        ps.graphRead
          ? h('div', { className: 'pp-phys-graph', html: renderRichText(`**读图动作**：${ps.graphRead}`) })
          : null
      )
    );
  }

  if (tools.length || p.idea) {
    wrap.appendChild(
      h(
        'div',
        { className: 'pp-phys-sec' },
        h('div', { className: 'pp-phys-sec-title' }, '③ 工具选择与方程骨架（一段一定律）'),
        tools.length
          ? h('ol', { className: 'pp-phys-ol' }, ...tools.map((t) => h('li', { html: renderRichText(t) })))
          : h('div', { html: renderRichText(p.idea) })
      )
    );
  }

  if (pits.length) {
    wrap.appendChild(
      h(
        'div',
        { className: 'pp-phys-sec is-pit' },
        h('div', { className: 'pp-phys-sec-title' }, '④ 高频陷阱 & 自检点'),
        h('ul', { className: 'pp-phys-ul' }, ...pits.map((pt) => h('li', { html: renderRichText(pt) })))
      )
    );
  }

  if (p.answer) {
    wrap.appendChild(h('div', { className: 'pp-phys-ans', html: renderRichText(`**⑤ 参考答案**：${p.answer}`) }));
  }
  return wrap;
}

function renderMathRevealBody(p) {
  return h(
    'div',
    { className: 'pp-meta-box' },
    (p.anchors || []).length
      ? h('div', null, h('b', null, '触发信号：'), h('span', { html: renderRichText(p.anchors.join(' ｜ ')) }))
      : null,
    (p.pitfalls || []).length
      ? h('div', { style: { color: 'var(--clay)' } }, h('b', null, '核心坑点：'), h('span', { html: renderRichText(p.pitfalls.join('；')) }))
      : null,
    p.idea ? h('div', null, h('b', null, '破题思路：'), h('span', { html: renderRichText(p.idea) })) : null,
    p.answer ? h('div', null, h('b', null, '参考答案：'), h('span', { html: renderRichText(p.answer) })) : null
  );
}

/**
 * 渲染单道「上下单列讲义式」题目条目（留白舒展、无堆叠标签、带勾选框用于打印）
 */
export function renderSheetQuestionItem(
  p,
  {
    index = 1,
    priorityRank = 1,
    reasons = [],
    drillAction = null,
    checked = false,
    passed = false,
    onToggleCheck = null,
    onPass = null,
    onSaveToBank = null,
    onDelete = null,
  } = {}
) {
  const isPhys = p.subject === 'physics';
  const tier = normalizeTier(p.tier);
  const tierMeta = getTierMeta(tier);
  const actObj = drillAction ? DRILL_ACTIONS.find((a) => a.key === drillAction) : null;
  const summaryText = actObj
    ? `先练「${actObj.label}」（不硬算），点击展开核对`
    : '查看思路、坑点与参考答案';

  const idxStr = String(index).padStart(2, '0');
  const cb = h('input', {
    type: 'checkbox',
    checked,
    className: 'sim-item-cb',
    'aria-label': `勾选第 ${index} 题用于打印`,
    'data-testid': 'sim-q-check',
    onChange: (e) => onToggleCheck?.(p.id, e.target.checked),
  });

  const metaLine = [
    `优先级 #${priorityRank}`,
    getSubjectLabel(p.subject),
    p.topic || '',
    `${p.year || ''} ${p.region || ''}`.trim(),
  ]
    .filter(Boolean)
    .join(' · ');

  return h(
    'article',
    {
      className: `sim-sheet-item${passed ? ' is-passed' : ''}`,
      'data-testid': 'pp-card',
      'data-subject': p.subject,
      'data-tier': String(tier),
    },
    h(
      'div',
      { className: 'sim-sheet-item-head' },
      h(
        'label',
        { className: 'sim-sheet-check-wrap' },
        cb,
        h('span', { className: 'sim-sheet-num' }, idxStr)
      ),
      h(
        'div',
        { className: 'sim-sheet-title-col' },
        h(
          'div',
          { className: 'sim-sheet-title-row' },
          h('h3', { className: 'sim-sheet-qtitle' }, p.title),
          h('span', { className: `pill tier-pill is-${tierMeta.tone}`, 'data-testid': 'pp-tier-pill' }, tierMeta.short),
          passed ? h('span', { className: 'pill pill-pine' }, '已过关') : null
        ),
        h('div', { className: 'sim-sheet-sub' }, metaLine),
        reasons.length
          ? h('div', { className: 'sim-match-note', html: renderRichText(`匹配依据：${reasons.slice(0, 2).join(' · ')}`) })
          : null
      ),
      !p.isBuiltin && onDelete
        ? h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => onDelete(p) }, '删除')
        : null
    ),
    h('div', { className: 'sim-sheet-stem', html: renderRichText(p.stem || '') }),
    h(
      'details',
      { className: 'fold sim-sheet-fold', 'data-testid': 'pp-reveal' },
      h('summary', null, summaryText),
      isPhys ? renderPhysicsRevealBody(p) : renderMathRevealBody(p)
    ),
    h(
      'div',
      { className: 'sim-sheet-foot' },
      h(
        'button',
        {
          type: 'button',
          className: `btn btn-sm ${passed ? 'btn-soft' : 'btn-outline'}`,
          'data-testid': 'pp-pass-btn',
          onClick: () => {
            const nextPassed = !passed;
            markPastPaperPassed(p.id, nextPassed);
            if (nextPassed) toast(`第 ${index} 题已标记过关！`, 'ok', 2000);
            onPass?.(p, nextPassed);
          },
        },
        passed ? '已过关 ✓' : '标记过关'
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          style: { color: 'var(--clay)' },
          'data-testid': 'pp-save-bank-btn',
          onClick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              const saved = await savePastPaperToWrongBank(p);
              toast(`已收进错题库：《${saved.title}》（已排入 4 轮复习）`, 'ok', 3400);
              await onSaveToBank?.(saved);
            } catch (err) {
              toast(`收录失败：${err?.message || err}`, 'err');
            } finally {
              btn.disabled = false;
            }
          },
        },
        '做错 → 收进错题库'
      )
    )
  );
}

/**
 * 错题卡点击「练同类题」弹出的单列上下滚动练习卷（一次 1 个级别 · 3 道题 · 可换题 · 可打印）
 */
export function openSimilarPracticeModal({ title, query, onBankChanged } = {}) {
  const root = document.getElementById('overlay-root') || document.body;
  const scrim = h('div', { className: 'scrim sim-scrim' });
  const sheet = h('div', {
    className: 'sim-focus-sheet is-sheet-scroll',
    role: 'dialog',
    'aria-modal': 'true',
    'data-testid': 'sim-practice-modal',
  });
  const wrap = h('div', { className: 'sim-focus-wrap' }, sheet);

  let poolByTier = { 1: [], 2: [], 3: [] };
  let activeTier = 1;
  let batchIndex = 0;
  const selectedIds = new Set();
  let loading = true;

  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };

  function close() {
    document.removeEventListener('keydown', onKey);
    scrim.classList.remove('is-open');
    sheet.classList.remove('is-open');
    setTimeout(() => {
      scrim.remove();
      wrap.remove();
    }, 180);
  }

  scrim.addEventListener('click', close);
  document.addEventListener('keydown', onKey);

  async function load() {
    loading = true;
    render();
    const [hits, allPapers] = await Promise.all([
      // 三阶讲义**只**在 pastPapers 内检索：加入储备题会把内置 16 题挤出前 30 名，
      // 导致「匹配依据」标签全部丢失。储备题由五阶闯关（openLadderPracticeModal）负责。
      findSimilarPastPapers({ ...query, tier: 'all', limit: 30, includeReserve: false }),
      db.getAll('pastPapers').catch(() => []),
    ]);
    const hitMap = new Map(hits.map((x) => [x.paper.id, x]));
    const subj = query?.subject && query.subject !== 'all' ? query.subject : null;
    const sameSubjPapers = subj ? allPapers.filter((p) => p.subject === subj) : allPapers;

    const grouped = { 1: [], 2: [], 3: [] };
    for (const pp of sameSubjPapers) {
      const t = normalizeTier(pp.tier);
      const hit = hitMap.get(pp.id);
      grouped[t].push({
        paper: pp,
        score: hit ? hit.score + 10 : 0, // 强匹配优先排前面，同科同阶补充排后面
        reasons: hit ? hit.reasons : [],
      });
    }
    poolByTier = grouped;
    if (grouped[1].length) activeTier = 1;
    else if (grouped[2].length) activeTier = 2;
    else if (grouped[3].length) activeTier = 3;
    batchIndex = 0;
    selectedIds.clear();
    loading = false;
    render();
  }

  function render() {
    clear(sheet);
    const passedSet = getPassedPaperIds();
    const sorted = sortByPriority(poolByTier[activeTier] || [], passedSet);
    const total = sorted.length;
    const totalBatches = Math.max(1, Math.ceil(total / BATCH_SIZE));
    if (batchIndex >= totalBatches) batchIndex = 0;
    const start = batchIndex * BATCH_SIZE;
    const batchItems = sorted.slice(start, start + BATCH_SIZE);
    const curTierMeta = getTierMeta(activeTier);

    const batchPaperIds = batchItems.map((x) => x.paper.id);
    const allBatchSelected = batchPaperIds.length > 0 && batchPaperIds.every((id) => selectedIds.has(id));
    const selectedPapers = sorted.map((x) => x.paper).filter((p) => selectedIds.has(p.id));

    // 1. 顶部安静页头
    sheet.appendChild(
      h(
        'header',
        { className: 'sim-focus-head' },
        h(
          'div',
          { className: 'sim-focus-head-meta' },
          h('div', { className: 'sim-focus-eyebrow' }, '同类题阶梯练习 · 一次 3 题 · 上下浏览'),
          h('h2', { className: 'sim-focus-title' }, title || '同类题练习')
        ),
        h(
          'button',
          { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'sim-modal-close', onClick: close },
          '返回错题库'
        )
      )
    );

    // 2. 顶部控制栏：下拉菜单选一阶/二阶/三阶 + 全选本组 + 打印所选 + 换一组题
    const tierSelect = h(
      'select',
      {
        className: 'input sim-tier-select',
        'aria-label': '选择难度阶梯',
        'data-testid': 'sim-tier-select',
        onChange: (e) => {
          activeTier = Number(e.target.value) || 1;
          batchIndex = 0;
          selectedIds.clear();
          render();
        },
      },
      ...DIFFICULTY_TIERS.map((t) =>
        h(
          'option',
          { value: String(t.key), selected: activeTier === t.key },
          `${t.label}（共 ${(poolByTier[t.key] || []).length} 题）`
        )
      )
    );

    const selectAllCb = h('input', {
      type: 'checkbox',
      checked: allBatchSelected,
      'data-testid': 'sim-select-all',
      onChange: (e) => {
        if (e.target.checked) batchPaperIds.forEach((id) => selectedIds.add(id));
        else batchPaperIds.forEach((id) => selectedIds.delete(id));
        render();
      },
    });

    const nextBatchBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        'data-testid': 'sim-next-batch-btn',
        onClick: () => {
          if (totalBatches > 1) {
            batchIndex = (batchIndex + 1) % totalBatches;
            selectedIds.clear();
            toast(`已切换到第 ${batchIndex + 1} 组（共 ${totalBatches} 组）`, 'ok', 2000);
            render();
            const bodyEl = sheet.querySelector('.sim-focus-body');
            if (bodyEl) bodyEl.scrollTop = 0;
          } else {
            const nextTier = activeTier < 3 ? activeTier + 1 : 1;
            activeTier = nextTier;
            batchIndex = 0;
            selectedIds.clear();
            toast(`本阶已全部展示，已切换至 ${getTierMeta(nextTier).label}`, 'info', 2400);
            render();
          }
        },
      },
      totalBatches > 1 ? `换一组题（第 ${batchIndex + 1}/${totalBatches} 组）` : `换到${getTierMeta(activeTier < 3 ? activeTier + 1 : 1).short}`
    );

    const printBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        'data-testid': 'sim-print-btn',
        onClick: () => {
          const targets = selectedPapers.length ? selectedPapers : batchItems.map((x) => x.paper);
          openPastPapersPrintModal(targets, {
            sheetTitle: `${title || '同类题练习'} · ${curTierMeta.label}`,
          });
        },
      },
      selectedPapers.length > 0 ? `打印所选（${selectedPapers.length} 题）` : `打印本组 ${batchItems.length} 题`
    );

    sheet.appendChild(
      h(
        'div',
        { className: 'sim-toolbar', 'data-testid': 'sim-toolbar' },
        h('div', { className: 'sim-toolbar-left' }, tierSelect),
        h(
          'div',
          { className: 'sim-toolbar-right' },
          h('label', { className: 'sim-selall-lbl' }, selectAllCb, h('span', null, `全选本组（${selectedPapers.length}/${batchItems.length}）`)),
          nextBatchBtn,
          printBtn
        )
      )
    );

    // 3. 上下单列滚动看题区（绝不堆叠卡片）
    const body = h('div', { className: 'sim-focus-body' });

    if (loading) {
      body.appendChild(h('div', { className: 'sim-focus-empty muted' }, '正在按优先级排队匹配同类题…'));
      sheet.appendChild(body);
      return;
    }

    if (!batchItems.length) {
      body.appendChild(
        h('div', { className: 'sim-focus-empty muted' }, `「${curTierMeta.label}」下暂无题目，可从上方下拉菜单切换其他阶梯。`)
      );
      sheet.appendChild(body);
      return;
    }

    const listEl = h(
      'div',
      { className: 'sim-sheet', 'data-testid': 'sim-vertical-sheet' },
      ...batchItems.map((entry, idx) =>
        renderSheetQuestionItem(entry.paper, {
          index: start + idx + 1,
          priorityRank: start + idx + 1,
          reasons: entry.reasons,
          checked: selectedIds.has(entry.paper.id),
          passed: passedSet.has(entry.paper.id),
          onToggleCheck: (id, isOn) => {
            if (isOn) selectedIds.add(id);
            else selectedIds.delete(id);
            render();
          },
          onPass: () => render(),
          onSaveToBank: async () => {
            await onBankChanged?.();
          },
        })
      ),
      h(
        'div',
        { className: 'sim-batch-footer' },
        h('span', { className: 'muted', style: { fontSize: '13px' } }, `当前展示：${curTierMeta.label} · 第 ${start + 1}–${start + batchItems.length} 题（按优先级排队，共 ${total} 题）`),
        h(
          'div',
          { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              onClick: () => {
                const targets = selectedPapers.length ? selectedPapers : batchItems.map((x) => x.paper);
                openPastPapersPrintModal(targets, { sheetTitle: `${title || '同类题练习'} · ${curTierMeta.label}` });
              },
            },
            selectedPapers.length > 0 ? `打印所选 ${selectedPapers.length} 题` : '打印本组 3 题'
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              onClick: () => nextBatchBtn.click(),
            },
            totalBatches > 1 ? '这 3 题做完了，换下一组 →' : `进下一阶（${getTierMeta(activeTier < 3 ? activeTier + 1 : 1).short}）→`
          )
        )
      )
    );

    body.appendChild(listEl);
    sheet.appendChild(body);
  }

  root.appendChild(scrim);
  root.appendChild(wrap);
  requestAnimationFrame(() => {
    scrim.classList.add('is-open');
    sheet.classList.add('is-open');
  });
  load();
  return { close };
}

/* ============================================================================
 * 五阶单题动态闯关模式（任务 4）
 * ----------------------------------------------------------------------------
 * 与上面的「三阶讲义」并存、互不影响：
 * - 三阶讲义（openSimilarPracticeModal）：一次 3 题、可勾选打印，供「全部同类题库」使用；
 * - 五阶闯关（本函数）：一次只出 1 题、做对升阶 / 做错本阶再练、可手选阶梯。
 *
 * 【红线】全程不向 problems / reviews / cards 写入任何记录；
 * 「已击穿」只写 localStorage（ladder.js 的 CLEARED_STORAGE_KEY）。
 * 只有用户显式点「收入错题本并加入四轮复习」才走 savePastPaperToWrongBank()
 * → db.saveProblem({ isReserve: false }) → enrollToFourRoundReview()。
 * ========================================================================== */

/** 指纹细账里并排对比的字段 */
const FP_COMPARE_FIELDS = [
  { key: 'leadModel', label: '主角模型' },
  { key: 'subPattern', label: '子模式' },
  { key: 'tools', label: '核心方法', isList: true },
  { key: 'pitfalls', label: '坑点', isList: true },
  { key: 'triggerSignals', label: '触发信号', isList: true },
  { key: 'knowledgePoints', label: '知识点', isList: true },
  { key: 'skeleton', label: '去壳骨架' },
];

function fpText(val, isList) {
  if (isList) return (Array.isArray(val) ? val : []).filter(Boolean).join(' ｜ ') || '—';
  return String(val || '').trim() || '—';
}

/**
 * 渲染一道题的原图组。
 *
 * 图片由 `scripts/bind_mineru_images.py` 压缩为 webp 后写入 `questionMeta[key].images`，
 * 字段为 `{ src, w, h, printedPage?, bbox? }`。`src` 已是站点相对路径，
 * 需补 `./` 前缀才能在 hash 路由（`#/library/...`）下正确解析。
 *
 * @param {Array<{src: string, w?: number, h?: number}>} images
 * @param {string} testId
 */
function renderQuestionImages(images, testId) {
  const list = (Array.isArray(images) ? images : []).filter((im) => im?.src);
  if (!list.length) return null;
  return h(
    'div',
    { className: 'ladder-images', 'data-testid': testId },
    ...list.map((im, i) => {
      const src = /^[a-z][a-z0-9+.-]*:/i.test(im.src) || im.src.startsWith('//') ? null : `./${String(im.src).replace(/^\.?\//, '')}`;
      if (!src) return null;
      return h(
        'figure',
        { className: 'ladder-figure' },
        h('img', {
          className: 'ladder-img',
          src,
          alt: `题图 ${i + 1}`,
          loading: 'lazy',
          decoding: 'async',
          ...(im.w && im.h ? { width: im.w, height: im.h } : {}),
        })
      );
    })
  );
}

/**
 * 渲染「查看指纹与相似度细账」折叠面板：原题与本题并排对比 + 四维得分。
 */
function renderFingerprintDetail({ entry, query }) {
  const qFp = query?.fingerprint || {};
  const cFp = entry?.item?.fingerprint || entry?.paper?.fingerprint || {};
  const dims = entry?.dims || {};

  const rows = FP_COMPARE_FIELDS.map((f) =>
    h(
      'tr',
      null,
      h('th', { scope: 'row' }, f.label),
      h('td', { className: 'ladder-fp-cell' }, fpText(qFp[f.key], f.isList)),
      h('td', { className: 'ladder-fp-cell' }, fpText(cFp[f.key], f.isList))
    )
  );

  // 骨架缺失时诚实标注（物理 476 条如此），绝不拿标题或题干硬凑
  if (entry?.item?.skeletonMissing || entry?.paper?.skeletonMissing) {
    rows.push(
      h(
        'tr',
        { className: 'is-warn' },
        h('th', { scope: 'row' }, '去壳骨架'),
        h('td', { className: 'ladder-fp-cell', colSpan: '2' }, '⚠️ 本题原始数据未提供去壳骨架（骨架待补），不影响其余三维打分')
      )
    );
  }

  const dimRows = Object.entries(dims).map(([key, d]) =>
    h(
      'tr',
      { className: d.boosted ? 'is-boosted' : '' },
      h('th', { scope: 'row' }, `${d.label}（${d.weight}%）`),
      h('td', null, `${Math.round(d.score * 100)}%`),
      h('td', { className: 'ladder-fp-cell' }, (d.hits || []).join('；') || '—')
    )
  );

  return h(
    'details',
    { className: 'fold ladder-fp-fold', 'data-testid': 'ladder-fp-detail' },
    h('summary', null, '查看指纹与相似度细账'),
    h(
      'div',
      { className: 'fold-body ladder-fp-body' },
      h('div', { className: 'ladder-fp-cap' }, '原题 vs 本题 · 去壳骨架与坑点命中'),
      h(
        'table',
        { className: 'ladder-fp-table' },
        h('thead', null, h('tr', null, h('th', null, '字段'), h('th', null, '原题'), h('th', null, '本题'))),
        h('tbody', null, ...rows)
      ),
      h('div', { className: 'ladder-fp-cap', style: { marginTop: '12px' } }, `四维加权得分 · 综合相似度 ${entry?.matchPct ?? 0}%`),
      h(
        'table',
        { className: 'ladder-fp-table is-dim' },
        h('thead', null, h('tr', null, h('th', null, '维度'), h('th', null, '命中率'), h('th', null, '命中明细'))),
        h('tbody', null, ...dimRows)
      )
    )
  );
}

/**
 * 打开「五阶单题动态闯关」弹窗。
 *
 * @param {{title?: string, query?: object, onBankChanged?: Function}} [opts]
 *   query 来自 buildQueryFromProblem()，可带 fingerprint / selfId / topic / queryText / subject
 * @returns {{close: Function}}
 */
export function openLadderPracticeModal({ title, query = {}, onBankChanged } = {}) {
  const root = document.getElementById('overlay-root') || document.body;
  const scrim = h('div', { className: 'scrim sim-scrim' });
  const sheet = h('div', {
    className: 'sim-focus-sheet is-sheet-scroll ladder-sheet',
    role: 'dialog',
    'aria-modal': 'true',
    'data-testid': 'ladder-modal',
  });
  const wrap = h('div', { className: 'sim-focus-wrap' }, sheet);

  let state = null;
  let loading = true;
  let aiBusy = false;
  let lastError = '';

  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };

  function close() {
    document.removeEventListener('keydown', onKey);
    scrim.classList.remove('is-open');
    sheet.classList.remove('is-open');
    setTimeout(() => {
      scrim.remove();
      wrap.remove();
    }, 180);
  }

  scrim.addEventListener('click', close);
  document.addEventListener('keydown', onKey);

  async function load() {
    loading = true;
    render();
    try {
      // 屡错雷达 → 定向加权（任务 3.3）
      const stats = await loadWeaknessStats();
      const boost = getBoostSets(stats);
      const ranked = await findSimilarPastPapers({
        ...query,
        tier: 'all',
        limit: 0, // 取全量，交由 ladder.js 分桶
        minPct: 1,
        boost,
        excludeIds: query.selfId ? [query.selfId] : [],
      });
      const buckets = bucketByLadder(ranked);
      state = createLadderState({ buckets, clearedIds: getClearedIds(), startLevel: 1 });
      lastError = '';
    } catch (err) {
      console.warn('[ladder] 加载失败：', err);
      lastError = err?.message || String(err);
      state = createLadderState({ buckets: bucketByLadder([]), clearedIds: [], startLevel: 1 });
    }
    loading = false;
    render();
  }

  function serveCurrent() {
    const entry = pickNext(state, state.level);
    if (entry) state = markServed(state, entry.item?.id || entry.paper?.id);
    return entry;
  }

  function handleCorrect(entry) {
    const id = entry.item?.id || entry.paper?.id;
    markCleared(id, true);
    const res = advanceOnCorrect(state, id);
    state = res.state;
    if (res.allCleared) {
      toast('🎉 五阶全部通关！后台同类题已刷完', 'ok', 3600);
    } else if (res.reachedTop && res.nextLevel === state.level) {
      toast('第五阶已击穿，可继续挑战本阶剩余题', 'ok', 2600);
    } else {
      toast(`已击穿，晋升至${getLadderMeta(res.nextLevel).short}`, 'ok', 2200);
    }
    render();
  }

  function handleWrong(entry) {
    const id = entry.item?.id || entry.paper?.id;
    const res = nextOnWrong(state, id);
    state = res.state;
    if (res.exhausted) {
      toast('本阶已无未做过的题，可跳阶或让 AI 现场改编', 'info', 2800);
    }
    render();
  }

  async function handleSaveToBank(entry) {
    const paper = entry.paper || entry.item;
    try {
      const saved = await savePastPaperToWrongBank(paper);
      toast(`已收入错题本：《${saved.title}》（已排入 4 轮复习）`, 'ok', 3400);
      await onBankChanged?.();
    } catch (err) {
      toast(`收录失败：${err?.message || err}`, 'err');
    }
  }

  async function handleAiVariant() {
    if (aiBusy) return;
    aiBusy = true;
    render();
    const qFp = query?.fingerprint || {};
    const meta = getLadderMeta(state.level);
    const targetDiff = Math.max(1, Math.min(5, state.level));
    try {
      const res = await generateVariantViaApi({
        subject: query?.subject || 'physics',
        level: state.level,
        leadModel: qFp.leadModel || query?.topic || '',
        pitfalls: qFp.pitfalls || [],
        tools: qFp.tools || [],
        skeleton: qFp.skeleton || '',
        difficulty: targetDiff,
      });
      if (!res.ok) {
        if (res.needPaste) {
          // 免 API 模式：复制提示词，由用户到 Gemini 网页版手动生成
          try {
            await navigator.clipboard.writeText(res.prompt);
            toast('未配置 API Key，已复制改编提示词，可粘贴到 Gemini 网页版生成', 'info', 4200);
          } catch {
            toast('未配置 API Key，请到设置中填写后再试', 'info', 3600);
          }
        } else {
          toast(`AI 改编失败：${res.error || '未知错误'}`, 'err');
        }
        return;
      }
      // 现场改编题插入当前阶梯最前面并立即出题
      const entry = { item: res.item, paper: res.item, matchPct: 0, dims: {}, hits: ['AI 按本阶难度现场改编'], boosted: false, reasons: ['AI 现场改编'] };
      const lv = state.level;
      state = {
        ...state,
        buckets: { ...state.buckets, [lv]: [entry, ...(state.buckets[lv] || [])] },
      };
      state = markServed(state, res.item.id);
      toast(`AI 已按${meta.short}难度现场改编 1 题`, 'ok', 2600);
    } catch (err) {
      toast(`AI 改编失败：${err?.message || err}`, 'err');
    } finally {
      aiBusy = false;
      render();
    }
  }

  function renderLadderBar() {
    return h(
      'div',
      { className: 'ladder-bar', 'data-testid': 'ladder-bar', role: 'tablist', 'aria-label': '五阶进度切换' },
      ...LADDER_LEVELS.map((lv) => {
        const meta = getLadderMeta(lv);
        const left = remainingCount(state, lv);
        const total = totalCount(state, lv);
        const active = state.level === lv;
        return h(
          'button',
          {
            type: 'button',
            role: 'tab',
            'aria-selected': String(active),
            className: `ladder-step is-${meta.tone}${active ? ' is-on' : ''}${left === 0 ? ' is-empty' : ''}`,
            'data-testid': `ladder-step-${lv}`,
            onClick: () => {
              const res = jumpToLevel(state, lv);
              if (res.ok) {
                // 手动跳阶后解除「全部通关」状态（用户要继续练某一阶）
                state = { ...res.state, finished: false };
                render();
              }
            },
          },
          h('span', { className: 'ladder-step-name' }, meta.short),
          h('span', { className: 'ladder-step-n' }, left > 0 ? `剩 ${left}` : total > 0 ? '已刷完' : '暂缺')
        );
      })
    );
  }

  function renderEmptyLevel() {
    const meta = getLadderMeta(state.level);
    const total = totalCount(state, state.level);
    const nextLv = findNextNonEmptyLevel(state, state.level + 1);
    return h(
      'div',
      { className: 'ladder-empty', 'data-testid': 'ladder-empty' },
      h('div', { className: 'ladder-empty-title' }, total > 0 ? `${meta.short}已刷完` : `${meta.short}后台题库暂缺`),
      h(
        'p',
        { className: 'muted' },
        total > 0
          ? '本阶所有匹配题都已击穿。绝不拿无关题硬凑 —— 请跳到下一个有题的阶梯，或让 AI 按本阶难度现场改编。'
          : '后台题库在本阶难度下暂无匹配题。绝不拿无关题硬凑 —— 请跳到下一个有题的阶梯，或让 AI 按本阶难度现场改编。'
      ),
      h(
        'div',
        { className: 'ladder-empty-actions' },
        nextLv
          ? h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                'data-testid': 'ladder-jump-next',
                onClick: () => {
                  state = { ...state, level: nextLv };
                  render();
                },
              },
              `跳至下一个有题的阶梯（${getLadderMeta(nextLv).short}）`
            )
          : null,
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            'data-testid': 'ladder-ai-variant',
            disabled: aiBusy,
            onClick: handleAiVariant,
          },
          aiBusy ? 'AI 改编中…' : `由 AI 按${meta.short}难度现场改编 1 题`
        )
      )
    );
  }

  function renderCard(entry) {
    const paper = entry.paper || entry.item;
    const meta = getLadderMeta(state.level);
    const sourceLabel = paper.sourceType || '历年真题';
    const hits = (entry.hits || []).slice(0, 6);
    // 兼容旧数据：只有 images 没有分组时，全部按题干图渲染
    const stemImgs = (paper.stemImages?.length || paper.orphanImages?.length)
      ? [...(paper.stemImages || []), ...(paper.orphanImages || [])]
      : (paper.images || []);
    const analysisImgs = paper.analysisImages || [];

    return h(
      'article',
      { className: 'ladder-card', 'data-testid': 'ladder-card' },
      h(
        'div',
        { className: 'ladder-card-head' },
        h('span', { className: `pill is-${meta.tone}`, 'data-testid': 'ladder-level-pill' }, meta.label),
        h('span', { className: 'pill pill-pine', 'data-testid': 'ladder-match-pct' }, `相似度 ${entry.matchPct ?? 0}%`),
        h('span', { className: 'pill pill-apricot', 'data-testid': 'ladder-source-badge' }, sourceLabel),
        paper.isAiVariant ? h('span', { className: 'pill pill-line' }, 'AI 现场改编') : null
      ),
      hits.length
        ? h('div', { className: 'ladder-hits', 'data-testid': 'ladder-hits' }, ...hits.map((x) => h('span', { className: `ladder-hit${x.startsWith('🔥') ? ' is-boosted' : ''}` }, x)))
        : null,
      h('h3', { className: 'ladder-title' }, paper.title || '同类题'),
      h('div', { className: 'ladder-stem', html: renderRichText(paper.stem || '（本题题面待补）') }),
      renderQuestionImages(stemImgs, 'ladder-stem-images'),
      paper.missingImages
        ? h('div', { className: 'ladder-note' }, `⚠️ 原题含 ${paper.missingImages} 张 MinerU 原图，尚未绑定到本地（见 APP_SPEC 待办交接备忘）`)
        : null,
      renderFingerprintDetail({ entry, query }),
      paper.analysis
        ? h(
            'details',
            { className: 'fold ladder-ans-fold' },
            h('summary', null, '做完了？展开原书解析核对'),
            h(
              'div',
              { className: 'fold-body' },
              h('div', { html: renderRichText(paper.analysis) }),
              renderQuestionImages(analysisImgs, 'ladder-analysis-images')
            )
          )
        : null,
      h(
        'div',
        { className: 'ladder-actions' },
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary',
            'data-testid': 'ladder-correct-btn',
            onClick: () => handleCorrect(entry),
          },
          state.level >= LADDER_LEVELS.length ? '我做对了 → 完成第五阶' : '我做对了 → 升下一阶'
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-outline',
            'data-testid': 'ladder-wrong-btn',
            onClick: () => handleWrong(entry),
          },
          '我做错了 → 本阶再练一题'
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            style: { color: 'var(--clay)' },
            'data-testid': 'ladder-save-bank-btn',
            onClick: () => handleSaveToBank(entry),
          },
          '收入错题本并加入四轮复习'
        )
      )
    );
  }

  function render() {
    clear(sheet);

    sheet.appendChild(
      h(
        'header',
        { className: 'sim-focus-head' },
        h(
          'div',
          { className: 'sim-focus-head-meta' },
          h('div', { className: 'sim-focus-eyebrow' }, '五阶单题动态闯关 · 一次 1 题 · 做对升阶'),
          h('h2', { className: 'sim-focus-title' }, title || '同类题闯关')
        ),
        h('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'ladder-close', onClick: close }, '返回')
      )
    );

    if (loading) {
      sheet.appendChild(h('div', { className: 'sim-focus-body' }, h('div', { className: 'sim-focus-empty muted' }, '正在按四维加权检索并分入五阶…')));
      return;
    }

    if (!state) {
      sheet.appendChild(h('div', { className: 'sim-focus-body' }, h('div', { className: 'sim-focus-empty muted' }, lastError || '加载失败')));
      return;
    }

    sheet.appendChild(renderLadderBar());

    const body = h('div', { className: 'sim-focus-body' });
    if (state.finished) {
      body.appendChild(
        h(
          'div',
          { className: 'ladder-empty', 'data-testid': 'ladder-all-clear' },
          h('div', { className: 'ladder-empty-title' }, '🎉 五阶全部通关'),
          h('p', { className: 'muted' }, '后台同类题已全部击穿。可让 AI 按任意阶难度现场改编，或回到错题本继续复习。'),
          h(
            'div',
            { className: 'ladder-empty-actions' },
            h('button', { type: 'button', className: 'btn btn-outline btn-sm', disabled: aiBusy, onClick: handleAiVariant }, aiBusy ? 'AI 改编中…' : '由 AI 现场改编 1 题')
          )
        )
      );
    } else {
      const entry = serveCurrent();
      body.appendChild(entry ? renderCard(entry) : renderEmptyLevel());
    }
    sheet.appendChild(body);
  }

  root.appendChild(scrim);
  root.appendChild(wrap);
  requestAnimationFrame(() => {
    scrim.classList.add('is-open');
    sheet.classList.add('is-open');
  });
  load();
  return { close };
}
