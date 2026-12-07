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
      findSimilarPastPapers({ ...query, tier: 'all', limit: 30 }),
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
