/**
 * 「我的题库」（全学科双层筛选）：
 * 第一层：按学科浏览（全部 / 物理 / 数学 / 英语 / 语文，带计数）
 * 第二层：专题板块胶囊（随所选学科动态切换）+ 题型 + 错因 + 批量勾选工具栏
 */
import { h, clear } from '../../core/dom.js';
import { db } from '../../core/db.js';
import { OTHER_BOARD, classifyBoards, getBoardsForSubject } from '../../core/boards.js';
import { inferPhysicsModelKey, getPhysicsModelMeta, buildQueryFromProblem, importBankBundleToDb } from '../../core/past-papers.js';
import { SUBJECTS, ERROR_TYPES, normalizeErrorType, inferSubject, getSubjectLabel, getDomainConfig, getTypeLabel } from '../../core/schema.js';
import { isDue, fmtDate } from '../../core/review.js';
import { formatSize } from '../../core/image-utils.js';
import { openProblemsPrintModal } from '../../core/print-engine.js';
import { toast } from '../../components/toast.js';
import { openModal } from '../../components/modal.js';
import { openLadderPracticeModal } from './similar-card.js?v=6';
import { renderKbTab } from './kb.js?v=20';
import { loadWeaknessStats, buildWarnings } from '../../core/weakness-stats.js';

const ERR_TYPES = ERROR_TYPES;

export async function renderBankTab(rootEl, { rerender, refreshCounts } = {}) {
  const [allProblems, progresses, reviews, allImages] = await Promise.all([
    db.getAll('problems'),
    db.getAll('progress'),
    db.getAll('reviews'),
    db.getAll('images').catch(() => []),
  ]);
  // 后台储备题（isReserve: true）不进前台错题列表；
  // 未标记的历史数据一律视为前台题，绝不被误伤
  const problems = allProblems.filter((p) => p?.isReserve !== true);
  problems.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  // 屡错雷达（任务 3）：只统计前台非储备错题与四轮复习做错记录
  const weaknessStats = await loadWeaknessStats({ problems, progress: progresses, reviews });
  const progMap = new Map(progresses.map((p) => [p.problemId, p]));
  const revMap = new Map(reviews.map((r) => [r.problemId, r]));
  const imgByProb = new Map();
  for (const im of allImages) {
    if (!imgByProb.has(im.problemId)) imgByProb.set(im.problemId, []);
    imgByProb.get(im.problemId).push(im);
  }

  const rows = problems.map((rec) => {
    const errs = new Set((progMap.get(rec.id)?.mistakes || []).map((m) => normalizeErrorType(m.errorType)));
    const subject = inferSubject(rec);
    const physModel = subject === 'physics' ? inferPhysicsModelKey(rec) : '';
    return { rec, subject, physModel, boards: classifyBoards(rec), errs, isBig: rec.type === 'calculation' };
  });

  const filter = { subject: 'all', board: '全部', size: '全部', err: '全部', physModel: '全部' };
  const selected = new Set();
  let subView = 'wrong'; // 'wrong' | 'similar'

  const subjectBar = h('div', { className: 'chip-bar', 'data-testid': 'subject-chips' });
  const chipBar = h('div', { className: 'chip-bar chip-bar-sm', 'data-testid': 'board-chips' });
  const sizeBar = h('div', { className: 'chip-bar chip-bar-sm' });
  const errBar = h('div', { className: 'chip-bar chip-bar-sm' });
  const physDiagBox = h('div', { className: 'phys-model-diag', 'data-testid': 'phys-model-diag' });
  const toolbar = h('div', { className: 'bank-toolbar', 'data-testid': 'bank-toolbar' });
  const list = h('div', { className: 'bank-grid', 'data-testid': 'bank-list' });

  function subjectRows() {
    return filter.subject === 'all' ? rows : rows.filter((r) => r.subject === filter.subject);
  }

  function visibleRows() {
    return subjectRows().filter((r) => {
      if (filter.board !== '全部' && !r.boards.has(filter.board)) return false;
      if (filter.size === '大题' && !r.isBig) return false;
      if (filter.size === '小题' && r.isBig) return false;
      if (filter.err !== '全部' && !r.errs.has(filter.err)) return false;
      if (filter.physModel !== '全部' && r.physModel !== filter.physModel) return false;
      return true;
    });
  }

  function chip(label, count, active, onClick, { disabled = false } = {}) {
    return h(
      'button',
      { type: 'button', className: `fchip${active ? ' is-on' : ''}`, 'aria-pressed': String(active), disabled, onClick, 'data-chip': label },
      label,
      count !== null ? h('span', { className: 'fchip-n' }, String(count)) : null
    );
  }

  function renderChips() {
    // 第一层：按学科浏览
    clear(subjectBar);
    const subjItems = h('div', { className: 'chip-items' });
    subjItems.appendChild(chip('全部', rows.length, filter.subject === 'all', () => { filter.subject = 'all'; filter.board = '全部'; filter.physModel = '全部'; refresh(); }));
    for (const s of SUBJECTS) {
      const n = rows.filter((r) => r.subject === s.key).length;
      subjItems.appendChild(
        chip(
          s.label,
          n,
          filter.subject === s.key,
          () => { filter.subject = s.key; filter.board = '全部'; filter.physModel = '全部'; refresh(); },
          { disabled: n === 0 && filter.subject !== s.key }
        )
      );
    }
    subjectBar.appendChild(h('span', { className: 'chip-label' }, '学科'));
    subjectBar.appendChild(subjItems);

    // 第二层：当前学科下的专题板块
    const pool = subjectRows();
    clear(chipBar);
    const boardItems = h('div', { className: 'chip-items' });
    boardItems.appendChild(chip('全部', pool.length, filter.board === '全部', () => { filter.board = '全部'; refresh(); }));
    const boardDefs = getBoardsForSubject(filter.subject);
    const seen = new Set();
    for (const b of boardDefs) {
      if (seen.has(b.key)) continue;
      seen.add(b.key);
      const n = pool.filter((r) => r.boards.has(b.key)).length;
      if (filter.subject === 'all' && n === 0) continue;
      boardItems.appendChild(chip(b.key, n, filter.board === b.key, () => { filter.board = b.key; refresh(); }, { disabled: n === 0 && filter.board !== b.key }));
    }
    const otherN = pool.filter((r) => r.boards.has(OTHER_BOARD)).length;
    if (otherN > 0) {
      boardItems.appendChild(chip(OTHER_BOARD, otherN, filter.board === OTHER_BOARD, () => { filter.board = OTHER_BOARD; refresh(); }));
    }
    chipBar.appendChild(h('span', { className: 'chip-label' }, '专题'));
    chipBar.appendChild(boardItems);

    clear(sizeBar);
    const sizeItems = h('div', { className: 'chip-items' });
    for (const s of ['全部', '大题', '小题']) {
      const n = s === '全部' ? pool.length : pool.filter((r) => (s === '大题') === r.isBig).length;
      sizeItems.appendChild(chip(s, n, filter.size === s, () => { filter.size = s; refresh(); }));
    }
    sizeBar.appendChild(h('span', { className: 'chip-label' }, '题型'));
    sizeBar.appendChild(sizeItems);

    clear(errBar);
    const errItems = h('div', { className: 'chip-items' });
    errItems.appendChild(chip('全部', null, filter.err === '全部', () => { filter.err = '全部'; refresh(); }));
    for (const e of ERR_TYPES) {
      const n = pool.filter((r) => r.errs.has(e)).length;
      errItems.appendChild(chip(e, n, filter.err === e, () => { filter.err = e; refresh(); }, { disabled: n === 0 && filter.err !== e }));
    }
    errBar.appendChild(h('span', { className: 'chip-label' }, '错因'));
    errBar.appendChild(errItems);
  }

  function selectedRows() {
    return rows.filter((r) => selected.has(r.rec.id));
  }

  function renderToolbar() {
    clear(toolbar);
    const vis = visibleRows();
    const allOn = vis.length > 0 && vis.every((r) => selected.has(r.rec.id));
    const cb = h('input', {
      type: 'checkbox',
      checked: allOn,
      'aria-label': '全选当前列表',
      onChange: () => {
        if (cb.checked) vis.forEach((r) => selected.add(r.rec.id));
        else vis.forEach((r) => selected.delete(r.rec.id));
        renderList();
        renderToolbar();
      },
    });
    const n = selected.size;
    toolbar.appendChild(h('label', { className: 'bank-selall' }, cb, h('span', { 'data-testid': 'sel-count' }, `全选（已选 ${n} 题）`)));
    const fileInput = h('input', {
      type: 'file',
      accept: '.json,application/json',
      style: { display: 'none' },
      onChange: async () => {
        const f = fileInput.files?.[0];
        if (!f) return;
        try {
          const bundle = JSON.parse(await f.text());
          const cnt = await importBankBundleToDb(bundle);
          toast(`已导入 ${cnt} 道题（含矢量图与基因指纹）`, 'ok');
          await refreshCounts?.();
          rerender();
        } catch (err) {
          toast(`导入失败：${err.message}`, 'err');
        }
      },
    });
    toolbar.appendChild(fileInput);
    toolbar.appendChild(
      h(
        'div',
        { className: 'row', style: { flexWrap: 'wrap', gap: '6px' } },
        h('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => fileInput.click() }, '导入题库包 JSON'),
        h('button', { type: 'button', className: 'btn btn-primary btn-sm', disabled: n === 0, 'data-testid': 'export-selected', onClick: openExportModal }, '导出所选（空白版 / 含解答版）'),
        h('button', { type: 'button', className: 'btn btn-danger btn-sm', disabled: n === 0, 'data-testid': 'delete-selected', onClick: confirmDelete }, '删除所选')
      )
    );
  }

  function openExportModal() {
    const sel = selectedRows();
    openProblemsPrintModal(sel.map((r) => r.rec));
  }

  function confirmDelete() {
    const sel = selectedRows();
    const deletable = sel.filter((r) => !r.rec.isDemo);
    const skipped = sel.length - deletable.length;
    if (deletable.length === 0) {
      toast('所选均为内置公开示范题，不可删除', 'info');
      return;
    }
    openModal({
      title: `删除 ${deletable.length} 道题？`,
      body: h('p', { className: 'muted', style: { fontSize: '14px' } }, `将同时删除题目的原图、复习计划、答题进度与认知卡片，并写入删除墓碑（另一台设备同步后也会移除）。此操作不可恢复。${skipped ? `（已自动跳过 ${skipped} 道内置示范题）` : ''}`),
      actions: [
        { label: '取消', variant: 'btn-outline' },
        {
          label: '确认删除',
          variant: 'btn-danger',
          onClick: async () => {
            // 【铁律】仅此二次确认后的显式删除才写墓碑
            for (const r of deletable) {
              await db.deleteProblem(r.rec.id, { confirmed: true });
            }
            toast(`已删除 ${deletable.length} 道题`, 'ok');
            rerender();
          },
        },
      ],
    });
  }

  function renderList() {
    clear(list);
    const vis = visibleRows();
    if (rows.length === 0) {
      list.appendChild(
        h('div', { className: 'card empty-card', style: { gridColumn: '1 / -1' } }, h('h2', null, '本地题库还没有题目'), h('p', null, '去「教我做题」传图或粘贴 JSON，题目会自动按学科归档在这里。'), h('a', { href: '#/upload', className: 'btn btn-primary' }, '去教我做题'))
      );
      return;
    }
    if (vis.length === 0) {
      list.appendChild(h('div', { className: 'card empty-card', style: { gridColumn: '1 / -1' } }, h('h2', null, '该筛选下暂无题目'), h('p', null, '换一个学科、专题或取消筛选看看。')));
      return;
    }
    for (const r of vis) {
      const { rec } = r;
      const rev = revMap.get(rec.id);
      const filesMeta = rec.files?.length ? rec.files : (imgByProb.get(rec.id) || []);
      const totalSize = filesMeta.reduce((a, f) => a + (f.size || f.blob?.size || 0), 0);
      const cb = h('input', {
        type: 'checkbox',
        checked: selected.has(rec.id),
        'aria-label': `勾选 ${rec.title}`,
        onChange: () => {
          if (cb.checked) selected.add(rec.id);
          else selected.delete(rec.id);
          renderToolbar();
          card.classList.toggle('is-sel', cb.checked);
        },
      });
      const card = h(
        'article',
        { className: `card bank-card${selected.has(rec.id) ? ' is-sel' : ''}`, dataset: { id: rec.id, subject: r.subject } },
        h(
          'div',
          { className: 'bank-card-top' },
          h('label', { className: 'bank-check' }, cb),
          h(
            'div',
            { className: 'case-tags grow' },
            h('span', { className: 'pill pill-pine' }, getSubjectLabel(r.subject)),
            h('span', { className: 'pill pill-apricot' }, getDomainConfig(rec.domain).label),
            h('span', { className: 'pill' }, getTypeLabel(rec.type)),
            rec.isDemo ? h('span', { className: 'pill pill-line' }, '公开示范题') : null
          )
        ),
        h('h3', { className: 'case-title' }, rec.title),
        h('div', { className: 'case-tags' }, ...[...r.boards].map((b) => h('span', { className: 'pill' }, b))),
        r.errs.size ? h('div', { className: 'case-tags' }, ...[...r.errs].map((e) => h('span', { className: 'pill pill-err' }, e))) : null,
        h(
          'div',
          { className: 'bank-meta' },
          h('span', null, `录入 ${fmtDate(rec.createdAt || Date.now())}`),
          h('span', null, filesMeta.length ? `原件 ${filesMeta.length} 个 · ${formatSize(totalSize)}` : '无上传原件'),
          rev ? h('span', { className: isDue(rev) ? 'is-due' : '' }, `复习 ${rev.round || 0}/${rev.totalRounds || 4} 轮${isDue(rev) ? ' · 今日待复习' : ''}`) : null
        ),
        h(
          'div',
          { className: 'row-between', style: { marginTop: 'auto', paddingTop: '6px', gap: '6px', flexWrap: 'wrap' } },
          h(
            'div',
            { className: 'row', style: { gap: '6px', flexWrap: 'wrap' } },
            h('a', { href: `#/library/problem/${encodeURIComponent(rec.id)}`, className: 'btn btn-outline btn-sm', 'data-testid': 'open-detail' }, '查看留档'),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-outline btn-sm',
                'data-testid': 'open-inline-similar',
                onClick: () => {
                  const query = rec.data
                    ? buildQueryFromProblem(rec.data)
                    : { subject: r.subject, topic: r.physModel || [...r.boards][0] || '', queryText: rec.title || '' };
                  openLadderPracticeModal({
                    title: rec.title,
                    query,
                    onBankChanged: async () => {
                      await refreshCounts?.();
                    },
                  });
                },
              },
              '练同类题'
            )
          ),
          h('a', { href: `#/learn/${encodeURIComponent(rec.id)}`, className: 'btn btn-soft btn-sm' }, '互动精析 →')
        )
      );
      list.appendChild(card);
    }
  }

  function renderPhysModelDiag() {
    clear(physDiagBox);
    const physRows = rows.filter((r) => r.subject === 'physics');
    const show = (filter.subject === 'all' || filter.subject === 'physics') && physRows.length > 0;
    physDiagBox.classList.toggle('hidden', !show);
    if (!show) return;

    const counts = new Map();
    for (const r of physRows) {
      counts.set(r.physModel, (counts.get(r.physModel) || 0) + 1);
    }
    const sorted = [...counts.entries()].sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return getPhysicsModelMeta(a[0]).rank - getPhysicsModelMeta(b[0]).rank;
    });

    physDiagBox.appendChild(
      h(
        'div',
        { className: 'phys-diag-head' },
        h('strong', null, '物理错题按模型聚合诊断'),
        h('span', { className: 'muted' }, '（对照 13 年真题权重表：点击任一模型立刻聚焦该格错题；同格满 3 题建议做专项动作包）'),
        filter.physModel !== '全部'
          ? h(
              'div',
              { className: 'row', style: { marginLeft: 'auto', gap: '6px' } },
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-primary btn-sm',
                  onClick: () => {
                    openLadderPracticeModal({
                      title: `物理 · ${filter.physModel}`,
                      query: { subject: 'physics', topic: filter.physModel, queryText: filter.physModel },
                      onBankChanged: async () => {
                        await refreshCounts?.();
                      },
                    });
                  },
                },
                '刷该模型同类题'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm',
                  onClick: () => {
                    filter.physModel = '全部';
                    refresh();
                  },
                },
                '清除模型筛选'
              )
            )
          : null
      )
    );

    const pills = h('div', { className: 'phys-diag-pills' });
    for (const [mKey, cnt] of sorted) {
      const meta = getPhysicsModelMeta(mKey);
      const on = filter.physModel === mKey;
      const urgent = cnt >= 3;
      pills.appendChild(
        h(
          'button',
          {
            type: 'button',
            className: `phys-diag-pill${on ? ' is-on' : ''}${urgent ? ' is-urgent' : ''}`,
            'aria-pressed': String(on),
            onClick: () => {
              filter.subject = 'physics';
              filter.physModel = on ? '全部' : mKey;
              refresh();
            },
          },
          h('span', { className: 'pm-name' }, mKey),
          h('span', { className: 'pm-cnt' }, `${cnt} 题`),
          h('span', { className: 'pm-tier' }, urgent ? '建议专项包' : meta.share !== '—' ? `大题 ${meta.share}` : meta.tier)
        )
      );
    }
    physDiagBox.appendChild(pills);
  }

  function refresh() {
    renderChips();
    renderPhysModelDiag();
    renderToolbar();
    renderList();
  }

  /** 屡错雷达预警横幅（任务 3.2）：点击直接呼出五阶专项闯关 */
  function renderWeaknessBanner() {
    const warnings = buildWarnings(weaknessStats, { limit: 3 });
    if (!warnings.length) return null;
    const top = warnings[0];
    return h(
      'div',
      { className: 'weakness-banner', 'data-testid': 'weakness-banner', role: 'status' },
      h(
        'div',
        { className: 'weakness-banner-text' },
        h('span', { className: 'weakness-banner-icon' }, '⚠️'),
        h(
          'span',
          null,
          `【${top.name}】已累计出错 ${top.count} 次（${top.kindLabel}）`,
          warnings.length > 1 ? `，另有 ${warnings.length - 1} 个高频顽固点` : ''
        )
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          'data-testid': 'weakness-banner-cta',
          onClick: () => {
            openLadderPracticeModal({
              title: `专项闯关 · ${top.name}`,
              query: { subject: top.kind === 'leadModel' ? 'physics' : 'all', topic: top.kind === 'leadModel' ? top.name : '', queryText: top.name },
              onBankChanged: async () => {
                await refreshCounts?.();
              },
            });
          },
        },
        '点击开启五阶专项闯关'
      )
    );
  }

  const weaknessBanner = renderWeaknessBanner();

  const filterPanel = h('div', { className: 'filter-panel' }, subjectBar, chipBar, sizeBar, errBar);
  const wrongView = h('div', { className: 'bank' }, weaknessBanner, filterPanel, physDiagBox, toolbar, list);

  const similarHost = h('div', { className: 'kb-host' });
  let similarMounted = false;
  const subBar = h('div', { className: 'wb-section-switch', 'data-testid': 'bank-sub-switch' });

  async function syncSubView() {
    clear(subBar);
    subBar.appendChild(
      h(
        'button',
        {
          type: 'button',
          className: `fchip${subView === 'wrong' ? ' is-on' : ''}`,
          'data-testid': 'bank-sub-wrong',
          onClick: () => { subView = 'wrong'; syncSubView(); },
        },
        `我的错题（${rows.length}）`
      )
    );
    subBar.appendChild(
      h(
        'button',
        {
          type: 'button',
          className: `fchip${subView === 'similar' ? ' is-on' : ''}`,
          'data-testid': 'bank-sub-similar',
          onClick: () => { subView = 'similar'; syncSubView(); },
        },
        '全部同类题库（一 / 二 / 三阶）'
      )
    );
    wrongView.style.display = subView === 'wrong' ? '' : 'none';
    similarHost.style.display = subView === 'similar' ? '' : 'none';
    if (subView === 'similar' && !similarMounted) {
      similarMounted = true;
      await renderKbTab(similarHost, { rerender, refreshCounts });
    }
  }

  rootEl.appendChild(subBar);
  rootEl.appendChild(wrongView);
  rootEl.appendChild(similarHost);
  refresh();
  await syncSubView();
  return () => {};
}
