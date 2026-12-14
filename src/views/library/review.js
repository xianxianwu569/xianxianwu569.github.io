/**
 * 「4 轮过关复习」（全学科支持，含语文文言文红灯考点）：
 * 当天在题末做「认知自测卡」/ 文言文「当天快刷」即算当天回顾；
 * 正式 4 轮：第 1 天 · 第 3 天（做对直跳第 15 天，做错走 7→15 天）· 第 7 天 · 第 15 天
 */
import { h, clear } from '../../core/dom.js';
import { db } from '../../core/db.js';
import { bus } from '../../core/bus.js';
import { SUBJECTS, inferSubject, getSubjectLabel, getTypeLabel } from '../../core/schema.js';
import { isDue, isFinished, scheduleOf, getTotalRounds, fmtDate, OFFSETS_DAYS } from '../../core/review.js';
import { TRACK_RETRIEVAL, getTrackOffsets, readExamSprintFromSettings, CONSECUTIVE_CLEAR_TARGET } from '../../core/dual-track-review.js';
import {
  RED_CAT_MAP,
  CLASSICAL_OFFSETS,
  isPointDue,
  isPointFinished,
  pointScheduleOf,
} from '../../core/classical.js';
import { createFlashcardStage } from '../read/shared.js';
import { foregroundOnly } from '../../core/review-enroll.js';
import { toast } from '../../components/toast.js';
import { openModal } from '../../components/modal.js';
import { rollbackReviewCard } from '../../core/review-undo.js';

export async function renderReviewTab(rootEl) {
  const host = h('div');
  rootEl.appendChild(host);

  const hashQuery = (location.hash.split('?')[1] || '');
  const initSubj = new URLSearchParams(hashQuery).get('subject');
  let activeSubject = SUBJECTS.some((s) => s.key === initSubj) ? initSubj : 'all';
  let activeFlashcardItems = null;
  let activeFlashcardTitle = '';

  async function loadAll() {
    const [problems, reviews, classicalPts] = await Promise.all([
      db.getAll('problems').catch(() => []),
      db.getAll('reviews').catch(() => []),
      db.getAll('classicalPoints').catch(() => []),
    ]);
    const probMap = new Map(foregroundOnly(problems).map((p) => [p.id, p]));
    const probItems = reviews
      .filter((r) => probMap.has(r.problemId))
      // 已通过卡片「撤回当天刷」退出 4 轮计划的历史记录不再显示
      .filter((r) => r.inReview !== false && r.reviewStatus !== 'not_enrolled')
      .map((r) => {
        const rec = probMap.get(r.problemId);
        return { kind: 'problem', rev: r, rec, subject: inferSubject(rec), due: isDue(r), finished: isFinished(r) };
      });
    const clItems = classicalPts
      .filter((pt) => pt.day0Done)
      // 已通过卡片「撤回当天刷」退出 4 轮计划的考点不再显示
      .filter((pt) => pt.inReview !== false && pt.reviewStatus !== 'not_enrolled')
      .map((pt) => ({
        kind: 'classical',
        pt,
        rev: pt,
        subject: 'chinese',
        due: isPointDue(pt),
        finished: isPointFinished(pt),
      }));
    return [...probItems, ...clItems].sort((a, b) => (a.rev.nextDue ?? Infinity) - (b.rev.nextDue ?? Infinity));
  }

  let allItems = await loadAll();

  /**
   * 卡片右下角撤销入口：每张卡片常驻，按轮次切换文案。
   * round === 0 → 「撤回当天刷」（含历史已入队、无快照的条目）；
   * round >= 1 → 「撤销打卡」（步退 1 轮）。有快照优先走既有快照回滚。
   */
  function rollbackBtn(kind, id, round) {
    const isEnrollment = (round || 0) === 0;
    const label = isEnrollment ? '撤回当天刷' : '撤销打卡';
    return h(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm rv-undo-btn',
        'data-testid': isEnrollment ? 'rollback-to-day0' : 'undo-checkin-direct',
        title: isEnrollment ? '从 4 轮复习计划撤出，退回当天刷' : '回退 1 轮，排到今天立即复习',
        onClick: () =>
          openModal({
            title: `${label}？`,
            body: h(
              'p',
              { className: 'muted', style: { fontSize: '14px' } },
              isEnrollment
                ? '将把这条考点 / 错题从「4 轮复习计划」中撤出，回到「当天快刷 / 当天认知卡」待刷状态；4 轮排期与打卡进度不再计入计划，题干、配图、解析与作答内容均保留。'
                : '将回退 1 轮（例如 1/4 轮 → 0/4 轮），移除该轮最后一条打卡记录，清理该轮产生的排期标记，并排到今天立即可复习。'
            ),
            actions: [
              { label: '取消', variant: 'btn-outline' },
              {
                label: isEnrollment ? '确认撤回' : '确认撤销',
                variant: 'btn-danger',
                onClick: async () => {
                  const res = await rollbackReviewCard(kind, id);
                  toast(
                    res.ok
                      ? (isEnrollment ? '已撤回，回到当天刷待办' : '已撤销打卡，回到今日待复习')
                      : '这条记录没有可回退的复习状态',
                    res.ok ? 'ok' : 'info'
                  );
                  if (res.ok) {
                    allItems = await loadAll();
                    render();
                  }
                },
              },
            ],
          }),
      },
      label
    );
  }
  const subjBar = h('div', { className: 'chip-bar', style: { marginBottom: '16px' }, 'data-testid': 'review-subject-chips' });
  const bodyHost = h('div');

  function rowClassical(item, highlight) {
    const { pt } = item;
    const sched = pointScheduleOf(pt);
    const total = pt.totalRounds || CLASSICAL_OFFSETS.length;
    const round = Math.min(pt.round || 0, total);
    const finished = item.finished;
    const dueNow = item.due;

    return h(
      'article',
      { className: `card rv-card${highlight ? ' is-due' : ''}`, dataset: { id: pt.id, subject: 'chinese', kind: 'classical' }, 'data-testid': 'review-card' },
      h(
        'div',
        { className: 'rv-top' },
        h(
          'div',
          { className: 'grow' },
          h(
            'div',
            { className: 'case-tags' },
            h('span', { className: 'pill pill-pine' }, '语文 · 文言文'),
            pt.passageTitle ? h('span', { className: 'pill' }, pt.passageTitle) : null,
            Array.isArray(pt.skippedRounds) && pt.skippedRounds.length ? h('span', { className: 'pill pill-pine' }, '第3天过关 · 直跳第15天') : null,
            pt.r2Failed && !finished ? h('span', { className: 'pill pill-amber' }, '第3天曾错 · 走 7→15 天') : null
          ),
          h('h3', { className: 'rv-title' }, `「${pt.term}」— ${pt.sentence}`)
        ),
        h('span', { className: `rv-progress${finished ? ' is-done' : ''}`, 'data-testid': 'rv-progress' }, `${round}/${total} 轮`)
      ),
      h(
        'ol',
        { className: 'rv-steps', 'aria-label': '4 轮复习排期', style: { gridTemplateColumns: `repeat(${CLASSICAL_OFFSETS.length}, minmax(0, 1fr))` } },
        ...sched.map((ts, i) => {
          const isSkipped = Array.isArray(pt.skippedRounds) && pt.skippedRounds.includes(i);
          const state = i < round ? 'done' : i === round && !finished ? (dueNow ? 'due' : 'next') : 'future';
          const dayLabel = `第${CLASSICAL_OFFSETS[i]}天`;
          return h(
            'li',
            { className: `rv-step is-${state}` },
            h('span', { className: 'rv-dot' }, isSkipped ? '跳' : state === 'done' ? '✓' : String(i + 1)),
            h('span', { className: 'rv-day' }, dayLabel),
            h('span', { className: 'rv-date' }, isSkipped ? '已跳过' : fmtDate(ts))
          );
        })
      ),
      h(
        'div',
        { className: 'row-between' },
        h(
          'span',
          { className: 'muted', style: { fontSize: '13px' } },
          finished
            ? '四轮全部过关'
            : dueNow
              ? '今日待复习：盲考意思 / 翻译'
              : `下次复习：${fmtDate(pt.nextDue)}`
        ),
        h(
          'div',
          { className: 'rv-actions' },
          rollbackBtn('classical', pt.id, round),
          finished
            ? h('a', { href: `#/read/study?id=${encodeURIComponent(pt.passageId)}`, className: 'btn btn-outline btn-sm' }, '回看精读室')
            : h(
                'button',
                {
                  type: 'button',
                  className: `btn btn-sm ${dueNow ? 'btn-primary' : 'btn-outline'}`,
                  'data-testid': 'start-classical-review',
                  onClick: () => {
                    activeFlashcardItems = [pt];
                    activeFlashcardTitle = `文言文单条盲考 · ${pt.term}`;
                    render();
                  },
                },
                dueNow ? '立即盲考复习' : '提前盲考复习'
              )
        )
      )
    );
  }

  function row(item, highlight) {
    if (item.kind === 'classical') return rowClassical(item, highlight);
    const { rev, rec, subject } = item;
    const isRetrieval = rev.reviewTrack === TRACK_RETRIEVAL;
    const examSprint = readExamSprintFromSettings();
    const offsets = isRetrieval ? getTrackOffsets(TRACK_RETRIEVAL, { examSprint }) : OFFSETS_DAYS;
    const sched = scheduleOf(rev, { examSprint });
    const total = getTotalRounds(rev);
    const round = Math.min(rev.round || 0, total);
    const finished = isFinished(rev);
    const dueNow = isDue(rev, Date.now(), { examSprint });
    const consecutive = Number(rev.consecutivePasses) || 0;
    return h(
      'article',
      { className: `card rv-card${highlight ? ' is-due' : ''}`, dataset: { id: rec.id, subject }, 'data-testid': 'review-card' },
      h(
        'div',
        { className: 'rv-top' },
        h(
          'div',
          { className: 'grow' },
          h(
            'div',
            { className: 'case-tags' },
            h('span', { className: 'pill pill-pine' }, getSubjectLabel(subject)),
            h('span', { className: 'pill' }, getTypeLabel(rec.type)),
            isRetrieval ? h('span', { className: 'pill pill-pine' }, examSprint ? '检索轨 · 冲刺 1/7/15天' : '检索轨 · 1/7/30天') : null,
            isRetrieval && !finished && consecutive > 0 ? h('span', { className: 'pill pill-amber' }, `连续独立全对 ${consecutive}/${CONSECUTIVE_CLEAR_TARGET}`) : null,
            !isRetrieval && rev.todayChecked ? h('span', { className: 'pill pill-pine' }, '✓ 当天认知卡已回顾') : null,
            !isRetrieval && Array.isArray(rev.skippedRounds) && rev.skippedRounds.length ? h('span', { className: 'pill pill-pine' }, '第3天过关 · 直跳第15天') : null,
            !isRetrieval && rev.r2Failed && !finished ? h('span', { className: 'pill pill-amber' }, '第3天曾错 · 走 7→15 天') : null,
            rec.isDemo ? h('span', { className: 'pill pill-line' }, '公开示范题') : null
          ),
          h('h3', { className: 'rv-title' }, rec.title)
        ),
        h('span', { className: `rv-progress${finished ? ' is-done' : ''}`, 'data-testid': 'rv-progress' }, `${round}/${total} 轮`)
      ),
      h(
        'ol',
        { className: 'rv-steps', 'aria-label': isRetrieval ? '检索轨排期' : '4 轮复习排期', style: { gridTemplateColumns: `repeat(${offsets.length}, minmax(0, 1fr))` } },
        ...sched.map((ts, i) => {
          const isSkipped = Array.isArray(rev.skippedRounds) && rev.skippedRounds.includes(i);
          const state = i < round ? 'done' : i === round && !finished ? (dueNow ? 'due' : 'next') : 'future';
          const dayLabel = isRetrieval
            ? (i === 0 ? '第1天·60s盲测' : i === 1 ? '第7天·整题验收' : `第${offsets[i]}天·抽查清出`)
            : (i === 0 ? '第1天·思路' : `第${offsets[i]}天`);
          return h(
            'li',
            { className: `rv-step is-${state}` },
            h('span', { className: 'rv-dot' }, isSkipped ? '跳' : state === 'done' ? '✓' : String(i + 1)),
            h('span', { className: 'rv-day' }, dayLabel),
            h('span', { className: 'rv-date' }, isSkipped ? '已跳过' : fmtDate(ts))
          );
        })
      ),
      h(
        'div',
        { className: 'row-between' },
        h(
          'span',
          { className: 'muted', style: { fontSize: '13px' } },
          finished
            ? '四轮全部过关'
            : dueNow
              ? (round === 0 ? '今日待复习：思路与知识点回顾' : '今日待复习：无剧透重测')
              : `下次复习：${fmtDate(rev.nextDue)}`
        ),
        h(
          'div',
          { className: 'rv-actions' },
          rollbackBtn('problem', rec.id, round),
          finished
            ? h('a', { href: `#/learn/${encodeURIComponent(rec.id)}`, className: 'btn btn-outline btn-sm' }, '回看精析')
            : h(
                'a',
                { href: `#/library/retest/${encodeURIComponent(rec.id)}`, className: `btn btn-sm ${dueNow ? 'btn-primary' : 'btn-outline'}`, 'data-testid': 'start-review' },
                round === 0 ? (dueNow ? '回顾思路与知识点' : '提前回顾思路') : (dueNow ? '立即复习' : '提前复习')
              )
        )
      )
    );
  }

  function render() {
    clear(subjBar);
    subjBar.appendChild(h('span', { className: 'chip-label' }, '学科'));
    const mkChip = (key, label, count) =>
      h(
        'button',
        {
          type: 'button',
          className: `fchip${activeSubject === key ? ' is-on' : ''}`,
          disabled: key !== 'all' && count === 0 && activeSubject !== key,
          onClick: () => { activeSubject = key; render(); },
        },
        label,
        h('span', { className: 'fchip-n' }, String(count))
      );
    subjBar.appendChild(mkChip('all', '全部', allItems.length));
    for (const s of SUBJECTS) {
      subjBar.appendChild(mkChip(s.key, s.label, allItems.filter((x) => x.subject === s.key).length));
    }

    clear(bodyHost);
    const items = activeSubject === 'all' ? allItems : allItems.filter((x) => x.subject === activeSubject);
    const due = items.filter((x) => x.due);
    const rest = items.filter((x) => !x.due);
    const dueClassical = due.filter((x) => x.kind === 'classical').map((x) => x.pt);

    if (activeFlashcardItems) {
      bodyHost.appendChild(
        createFlashcardStage({
          items: activeFlashcardItems,
          modeLabel: activeFlashcardTitle || '语文 4 轮盲考',
          practiceOnly: false,
          onClose: async () => {
            activeFlashcardItems = null;
            allItems = await loadAll();
            render();
          },
          // 闪卡内撤销打卡后只刷新数据，不重绘舞台（否则会打断当前盲考队列）
          onUpdated: async () => {
            allItems = await loadAll();
          },
        })
      );
    }

    const dueSection = h(
      'section',
      { className: 'rv-due', 'data-testid': 'due-queue' },
      h(
        'div',
        { className: 'rv-due-head', style: { justifyContent: 'space-between', flexWrap: 'wrap' } },
        h('div', { className: 'row', style: { gap: '8px' } }, h('h2', null, '今日待复习'), h('span', { className: 'badge badge-warm' }, String(due.length))),
        dueClassical.length > 0 && !activeFlashcardItems
          ? h(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                'data-testid': 'review-batch-classical-btn',
                onClick: () => {
                  activeFlashcardItems = dueClassical;
                  activeFlashcardTitle = '语文 · 文言文到期连刷';
                  render();
                },
              },
              `一口气盲考到期文言文（${dueClassical.length} 条）`
            )
          : null
      ),
      due.length ? h('div', { className: 'rv-list' }, ...due.map((x) => row(x, true))) : h('p', { className: 'muted', style: { padding: '8px 2px' } }, '今天的复习都完成啦，新收的错题记得在题末点一下「认知自测卡」完成当天回顾～')
    );

    const allSection = h(
      'section',
      { style: { marginTop: '28px' } },
      h('div', { className: 'rv-due-head' }, h('h2', null, '全部复习计划'), h('span', { className: 'muted', style: { fontSize: '13px' } }, '第 1 天只复习思路（文言文第 1 天考意思/翻译）；第 3 天做对直跳第 15 天，做错走第 7、15 天')),
      rest.length ? h('div', { className: 'rv-list' }, ...rest.map((x) => row(x, false))) : h('p', { className: 'muted', style: { padding: '8px 2px' } }, '没有其他排期中的题目。')
    );

    bodyHost.appendChild(dueSection);
    bodyHost.appendChild(allSection);
  }

  host.appendChild(h('div', null, subjBar, bodyHost));
  render();

  // 任何入口（5 秒提示条 / 详情页 / 卡片按钮 / 顶栏极速录入 / 云端同步）变更后，列表立即重绘；
  // 闪卡舞台进行中时只刷新数据，避免打断当前盲考队列。
  let disposed = false;
  let refreshTimer = null;
  const scheduleReload = () => {
    if (disposed) return;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
      refreshTimer = null;
      if (disposed) return;
      allItems = await loadAll();
      if (!disposed && !activeFlashcardItems) render();
    }, 60);
  };
  const offs = [
    bus.on('review:changed', scheduleReload),
    bus.on('db:problems-changed', scheduleReload),
    bus.on('db:reviews-changed', scheduleReload),
    bus.on('db:classical-changed', scheduleReload),
    bus.on('ledger:changed', scheduleReload),
    bus.on('sync:merged', scheduleReload),
  ];

  return () => {
    disposed = true;
    if (refreshTimer) clearTimeout(refreshTimer);
    offs.forEach((off) => off());
  };
}
