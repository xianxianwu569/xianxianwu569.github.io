/**
 * 「全部同类题库」（上下单列讲义排版 · 下拉选一/二/三阶 · 优先级排队 · 一次 3 题可换题 · 可勾选打印）
 */
import { h, clear } from '../../core/dom.js';
import { db } from '../../core/db.js';
import { getSubjectLabel, inferSubject } from '../../core/schema.js';
import {
  DIFFICULTY_TIERS,
  DRILL_ACTIONS,
  normalizeTier,
  getTierMeta,
  buildQueryFromProblem,
  getPassedPaperIds,
} from '../../core/past-papers.js';
import { openPastPapersPrintModal } from '../../core/print-engine.js';
import {
  BATCH_SIZE,
  sortByPriority,
  renderSheetQuestionItem,
  openSimilarPracticeModal,
} from './similar-card.js?v=6';
import { toast } from '../../components/toast.js';
import { foregroundOnly } from '../../core/review-enroll.js';
import { openModal } from '../../components/modal.js';

export async function renderKbTab(rootEl, { rerender, refreshCounts } = {}) {
  const [papers, allProblems] = await Promise.all([
    db.getAll('pastPapers').catch(() => []),
    db.getAll('problems').catch(() => []),
  ]);
  // 后台储备题不出现在「按错题选同类练」下拉里
  const problems = foregroundOnly(allProblems);
  problems.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  const filter = { subject: 'all', tier: 1, topic: '全部' }; // 一次一个级别，默认一阶母题
  let mode = 'normal'; // 'normal' | 'drill'
  let activeDrillKey = 'model';
  let batchIndex = 0;
  const selectedIds = new Set();

  const matchProbSel = h(
    'select',
    { className: 'input', 'data-testid': 'pp-prob-select', style: { flex: '1', minWidth: '210px' } },
    h('option', { value: '' }, '或直接选一道错题，按一/二/三阶针对性练 3 题…'),
    ...problems.map((p) => h('option', { value: p.id }, `[${getSubjectLabel(inferSubject(p))}] ${p.title}`))
  );

  matchProbSel.addEventListener('change', () => {
    const pid = matchProbSel.value;
    if (!pid) return;
    const rec = problems.find((x) => x.id === pid);
    if (!rec) return;
    const query = rec.data
      ? buildQueryFromProblem(rec.data)
      : { subject: inferSubject(rec), topic: '', queryText: rec.title || '' };
    matchProbSel.value = '';
    openSimilarPracticeModal({
      title: rec.title,
      query,
      onBankChanged: async () => {
        await refreshCounts?.();
      },
    });
  });

  const drillBar = h('div', { className: 'drill-bar', 'data-testid': 'drill-bar' });
  const drillTipBox = h('div', { className: 'drill-tip' });
  const drillWrap = h('div', { className: 'hidden' }, drillBar, drillTipBox);

  const modeBtnNormal = h('button', { type: 'button', 'aria-pressed': 'true' }, '按阶梯刷题');
  const modeBtnDrill = h('button', { type: 'button', 'aria-pressed': 'false', 'data-testid': 'drill-mode-btn' }, '专项练动作');

  function setMode(next) {
    mode = next;
    modeBtnNormal.setAttribute('aria-pressed', String(mode === 'normal'));
    modeBtnDrill.setAttribute('aria-pressed', String(mode === 'drill'));
    drillWrap.classList.toggle('hidden', mode !== 'drill');
    if (mode === 'drill') {
      const act = DRILL_ACTIONS.find((a) => a.key === activeDrillKey) || DRILL_ACTIONS[0];
      filter.subject = act.subject;
      filter.topic = '全部';
      batchIndex = 0;
      renderDrillBar();
    } else {
      filter.subject = 'all';
      batchIndex = 0;
    }
    refresh();
  }

  modeBtnNormal.addEventListener('click', () => setMode('normal'));
  modeBtnDrill.addEventListener('click', () => setMode('drill'));

  function renderDrillBar() {
    clear(drillBar);
    for (const act of DRILL_ACTIONS) {
      const on = activeDrillKey === act.key;
      drillBar.appendChild(
        h(
          'button',
          {
            type: 'button',
            className: `fchip${on ? ' is-on' : ''}`,
            'aria-pressed': String(on),
            'data-drill-action': act.key,
            onClick: () => {
              activeDrillKey = act.key;
              filter.subject = act.subject;
              filter.topic = '全部';
              batchIndex = 0;
              renderDrillBar();
              refresh();
            },
          },
          act.label
        )
      );
    }
    const curAct = DRILL_ACTIONS.find((a) => a.key === activeDrillKey) || DRILL_ACTIONS[0];
    clear(drillTipBox);
    drillTipBox.appendChild(h('strong', null, `当前专项 · ${curAct.label}：`));
    drillTipBox.appendChild(h('span', null, curAct.tip));
  }

  const controlBar = h('div', { className: 'card sim-kb-controls', 'data-testid': 'pp-trainer' });
  const sheetHost = h('div', { 'data-testid': 'pp-list' });

  function refresh() {
    clear(controlBar);
    clear(sheetHost);

    const passedSet = getPassedPaperIds();
    const subjPool = filter.subject === 'all' ? papers : papers.filter((p) => p.subject === filter.subject);
    const topics = Array.from(new Set(subjPool.map((p) => p.topic).filter(Boolean)));
    if (filter.topic !== '全部' && !topics.includes(filter.topic)) filter.topic = '全部';

    const tierFiltered = subjPool.filter((p) => {
      if (normalizeTier(p.tier) !== filter.tier) return false;
      if (filter.topic !== '全部' && p.topic !== filter.topic) return false;
      return true;
    });

    // 按优先级排队：未过关优先 → 专项契合优先 → 年份新优先
    const ranked = sortByPriority(
      tierFiltered.map((p) => ({
        paper: p,
        score: mode === 'drill' && p.drillAction === activeDrillKey ? 5 : 0,
      })),
      passedSet
    );

    const total = ranked.length;
    const totalBatches = Math.max(1, Math.ceil(total / BATCH_SIZE));
    if (batchIndex >= totalBatches) batchIndex = 0;
    const start = batchIndex * BATCH_SIZE;
    const batchItems = ranked.slice(start, start + BATCH_SIZE);
    const curTierMeta = getTierMeta(filter.tier);

    const batchIds = batchItems.map((x) => x.paper.id);
    const allBatchSelected = batchIds.length > 0 && batchIds.every((id) => selectedIds.has(id));
    const selectedPapers = ranked.map((x) => x.paper).filter((p) => selectedIds.has(p.id));

    // 下拉菜单：难度（一阶/二阶/三阶）、学科、专题
    const tierSelect = h(
      'select',
      {
        className: 'input sim-tier-select',
        'aria-label': '选择难度阶梯',
        'data-testid': 'kb-tier-select',
        onChange: (e) => {
          filter.tier = Number(e.target.value) || 1;
          batchIndex = 0;
          selectedIds.clear();
          refresh();
        },
      },
      ...DIFFICULTY_TIERS.map((t) => {
        const cnt = subjPool.filter((p) => normalizeTier(p.tier) === t.key && (filter.topic === '全部' || p.topic === filter.topic)).length;
        return h('option', { value: String(t.key), selected: filter.tier === t.key }, `${t.label}（${cnt} 题）`);
      })
    );

    const subjSelect = h(
      'select',
      {
        className: 'input sim-filter-select',
        'aria-label': '选择学科',
        'data-testid': 'kb-subject-select',
        onChange: (e) => {
          filter.subject = e.target.value;
          filter.topic = '全部';
          batchIndex = 0;
          selectedIds.clear();
          refresh();
        },
      },
      h('option', { value: 'all', selected: filter.subject === 'all' }, `全部学科（${papers.length}）`),
      h('option', { value: 'physics', selected: filter.subject === 'physics' }, `物理（${papers.filter((p) => p.subject === 'physics').length}）`),
      h('option', { value: 'math', selected: filter.subject === 'math' }, `数学（${papers.filter((p) => p.subject === 'math').length}）`)
    );

    const topicSelect = h(
      'select',
      {
        className: 'input sim-filter-select',
        'aria-label': '选择专题或模型',
        'data-testid': 'kb-topic-select',
        onChange: (e) => {
          filter.topic = e.target.value;
          batchIndex = 0;
          selectedIds.clear();
          refresh();
        },
      },
      h('option', { value: '全部', selected: filter.topic === '全部' }, '全部专题 / 模型'),
      ...topics.map((t) => h('option', { value: t, selected: filter.topic === t }, t))
    );

    const selectAllCb = h('input', {
      type: 'checkbox',
      checked: allBatchSelected,
      'data-testid': 'kb-select-all',
      onChange: (e) => {
        if (e.target.checked) batchIds.forEach((id) => selectedIds.add(id));
        else batchIds.forEach((id) => selectedIds.delete(id));
        refresh();
      },
    });

    const swapBatch = () => {
      if (totalBatches > 1) {
        batchIndex = (batchIndex + 1) % totalBatches;
        selectedIds.clear();
        toast(`已换到第 ${batchIndex + 1} 组（共 ${totalBatches} 组）`, 'ok', 2000);
        refresh();
        sheetHost.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        const nextTier = filter.tier < 3 ? filter.tier + 1 : 1;
        filter.tier = nextTier;
        batchIndex = 0;
        selectedIds.clear();
        toast(`本阶已看完，已切换至 ${getTierMeta(nextTier).label}`, 'info', 2200);
        refresh();
      }
    };

    const doPrint = () => {
      const targets = selectedPapers.length ? selectedPapers : batchItems.map((x) => x.paper);
      openPastPapersPrintModal(targets, {
        sheetTitle: `同类题阶梯练习 · ${curTierMeta.label}`,
      });
    };

    // 顶部清爽两行控制栏
    controlBar.appendChild(
      h(
        'div',
        { className: 'row-between', style: { gap: '10px', flexWrap: 'wrap' } },
        h(
          'div',
          { className: 'row', style: { gap: '8px', flexWrap: 'wrap', flex: '1 1 320px' } },
          tierSelect,
          subjSelect,
          topicSelect
        ),
        h('div', { className: 'seg', role: 'group', 'data-testid': 'drill-mode-toggle' }, modeBtnNormal, modeBtnDrill)
      )
    );

    controlBar.appendChild(
      h(
        'div',
        { className: 'row-between', style: { gap: '10px', flexWrap: 'wrap', paddingTop: '10px', borderTop: '1px dashed var(--line)' } },
        h(
          'div',
          { className: 'row', style: { gap: '10px', flexWrap: 'wrap', flex: '1 1 260px' } },
          h('label', { className: 'sim-selall-lbl' }, selectAllCb, h('span', null, `全选本组（${selectedPapers.length}/${batchItems.length}）`)),
          matchProbSel
        ),
        h(
          'div',
          { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
          h(
            'button',
            { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'kb-next-batch-btn', onClick: swapBatch },
            totalBatches > 1 ? `换一组题（${batchIndex + 1}/${totalBatches}）` : `换到${getTierMeta(filter.tier < 3 ? filter.tier + 1 : 1).short}`
          ),
          h(
            'button',
            { type: 'button', className: 'btn btn-primary btn-sm', 'data-testid': 'kb-print-btn', onClick: doPrint },
            selectedPapers.length > 0 ? `打印所选（${selectedPapers.length} 题）` : `打印本组 ${batchItems.length} 题`
          )
        )
      )
    );

    controlBar.appendChild(drillWrap);

    // 上下单列讲义列表（每次最多 3 题，充足留白）
    if (!batchItems.length) {
      sheetHost.appendChild(
        h('div', { className: 'card card-pad muted', style: { textAlign: 'center', padding: '32px' } }, `「${curTierMeta.label}」在当前筛选下暂无题目，可从下拉菜单切换其他难度或专题。`)
      );
      return;
    }

    sheetHost.appendChild(
      h(
        'div',
        { className: 'sim-sheet sim-sheet-page', 'data-testid': 'kb-vertical-sheet' },
        ...batchItems.map((entry, idx) =>
          renderSheetQuestionItem(entry.paper, {
            index: start + idx + 1,
            priorityRank: start + idx + 1,
            drillAction: mode === 'drill' ? activeDrillKey : null,
            checked: selectedIds.has(entry.paper.id),
            passed: passedSet.has(entry.paper.id),
            onToggleCheck: (id, isOn) => {
              if (isOn) selectedIds.add(id);
              else selectedIds.delete(id);
              refresh();
            },
            onPass: () => refresh(),
            onSaveToBank: async () => {
              await refreshCounts?.();
            },
            onDelete: async (item) => {
              // 【铁律】必须经过二次确认弹窗，且只有确认后才写墓碑
              openModal({
                title: '删除该训练题？',
                body: h(
                  'p',
                  { className: 'muted', style: { fontSize: '14px' } },
                  `确定删除「${item.title || '该训练题'}」？将写入删除墓碑，另一台设备同步后也会移除。此操作不可恢复。`
                ),
                actions: [
                  { label: '取消', variant: 'btn-outline' },
                  {
                    label: '确认删除',
                    variant: 'btn-danger',
                    onClick: async () => {
                      await db.delete('pastPapers', item.id);
                      toast('已删除该训练题', 'info');
                      rerender?.();
                    },
                  },
                ],
              });
            },
          })
        ),
        h(
          'div',
          { className: 'sim-batch-footer' },
          h('span', { className: 'muted', style: { fontSize: '13px' } }, `${curTierMeta.label} · 当前第 ${start + 1}–${start + batchItems.length} 题（按优先级排队，共 ${total} 题）`),
          h(
            'div',
            { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
            h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: doPrint }, selectedPapers.length > 0 ? `打印所选 ${selectedPapers.length} 题` : `打印本组 ${batchItems.length} 题`),
            h('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: swapBatch }, totalBatches > 1 ? '这 3 题做完了，换下一组 →' : `进下一阶（${getTierMeta(filter.tier < 3 ? filter.tier + 1 : 1).short}）→`)
          )
        )
      )
    );
  }

  clear(rootEl);
  rootEl.appendChild(controlBar);
  rootEl.appendChild(sheetHost);
  renderDrillBar();
  refresh();
}
