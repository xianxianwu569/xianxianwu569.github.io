/**
 * V1.6 首页：清爽通栏「今日学习脉搏」+ 2×2 四学科卡片
 * 全站唯一录入入口收敛至顶栏「+ 录入」，彻底清除重复录入中枢与学科卡片右上角「+ 录入」。
 */
import { h } from '../core/dom.js';
import { db } from '../core/db.js';
import { bus } from '../core/bus.js';
import { icon } from '../components/icons.js';
import { loadUnifiedLedger } from '../core/weakness-stats.js';
import { computeGlobalCounts } from '../core/train-engine.js';

function subjectCard({ title, subtitle, iconName, entries }) {
  return h(
    'section',
    { className: 'subject-card' },
    h(
      'div',
      { className: 'subject-head' },
      h(
        'div',
        { className: 'subject-head-main' },
        h('span', { className: 'subject-icon', html: icon(iconName) }),
        h(
          'div',
          null,
          h('h2', { className: 'subject-title' }, title),
          h('p', { className: 'subject-sub' }, subtitle)
        )
      )
    ),
    h(
      'div',
      { className: 'subject-list' },
      ...entries.map((e) =>
        e.disabled
          ? h(
              'div',
              { className: 'subject-row is-disabled' },
              h('span', { className: 'subject-row-title' }, e.label),
              h('span', { className: 'subject-plan' }, '筹备中')
            )
          : h(
              'a',
              { href: e.href, className: 'subject-row', 'data-testid': e.testid },
              h(
                'span',
                { className: 'subject-row-text' },
                h('span', { className: 'subject-row-title' }, e.label),
                e.desc ? h('span', { className: 'subject-row-desc' }, e.desc) : null
              ),
              h('span', { className: 'subject-row-arrow', html: icon('arrowRight') })
            )
      )
    )
  );
}

export async function renderHomeView(rootEl) {
  let disposed = false;
  const metricsEl = h('p', { className: 'hub-metrics', 'data-testid': 'home-pulse-metrics' }, '正在汇总今日学习脉搏…');

  async function refreshPulse() {
    if (disposed) return;
    const [reviews, problems, cards, passages, classicalPoints, ledger] = await Promise.all([
      db.getAll('reviews').catch(() => []),
      db.getAll('problems').catch(() => []),
      db.getAll('cards').catch(() => []),
      db.getAll('passages').catch(() => []),
      db.getAll('classicalPoints').catch(() => []),
      loadUnifiedLedger().catch(() => ({ secondaryWarnings: [] })),
    ]);
    if (disposed) return;

    const counts = computeGlobalCounts({
      problems,
      reviews,
      cards,
      passages,
      classicalPoints,
      ledger,
    });
    const warnings = counts.warningsCount;
    const warningName = ledger.secondaryWarnings?.[0]?.key || '';
    const todayFlashTotal = counts.day0PointsDue + counts.sciActiveCardsCount;
    const flashPart = counts.pendingPassages > 0
      ? `今日待快刷 ${todayFlashTotal} 项（含文言 ${counts.pendingPassages} 篇）`
      : `今日待快刷 ${todayFlashTotal} 项`;
    metricsEl.textContent = `${flashPart} · 4 轮与 3 轮到期 ${counts.fourRoundDue} 项 · ${warnings ? `${warningName}预警 ${warnings} 项` : '暂无高频模型预警'}`;
  }

  await refreshPulse();

  const pulse = h(
    'section',
    { className: 'hub-card hub-pulse hub-pulse-full', 'data-testid': 'home-pulse' },
    h(
      'div',
      { className: 'hub-pulse-main' },
      h(
        'div',
        { className: 'hub-heading' },
        h('span', { className: 'hub-icon', html: icon('pulse') }),
        h('h2', null, '今日学习脉搏')
      ),
      metricsEl
    ),
    h(
      'a',
      { href: '#/train/today_flash', className: 'btn btn-primary hub-action', 'data-testid': 'home-goto-today-flash' },
      '进入当天快刷',
      h('span', { html: icon('arrowRight'), style: { display: 'inline-flex' } })
    )
  );

  const cards = h(
    'section',
    { className: 'subject-grid', 'aria-label': '四学科入口' },
    subjectCard({
      title: '物理',
      subtitle: '过程建模与临界分析',
      iconName: 'seed',
      entries: [
        { label: '模型错题库', desc: '两级模型目录 · 四格决策与五步深析', href: '#/library/bank?subject=physics', testid: 'home-physics-model' },
        { label: '原题与答案库', desc: '书本与自录底库 · 原图与完整解析', href: '#/library/bank?subject=physics&view=source', testid: 'home-physics-source' },
        { label: '动作特训', desc: '审题转译 · 首步破题 · 单点连击 · 坑点狙击', href: '#/train/action?subject=physics', testid: 'home-physics-action' },
      ],
    }),
    subjectCard({
      title: '数学',
      subtitle: '条件转化与模型拆解',
      iconName: 'chart',
      entries: [
        { label: '模型错题库', desc: '两级模型目录 · 四格决策与五步深析', href: '#/library/bank?subject=math', testid: 'home-math-model' },
        { label: '原题与答案库', desc: '书本与自录底库 · 原图与完整解析', href: '#/library/bank?subject=math&view=source', testid: 'home-math-source' },
        { label: '动作特训', desc: '审题转译 · 首步破题 · 单点连击 · 坑点狙击', href: '#/train/action?subject=math', testid: 'home-math-action' },
      ],
    }),
    subjectCard({
      title: '语文',
      subtitle: '结构精读与语言鉴赏',
      iconName: 'book',
      entries: [
        { label: '文言文精读', desc: '单篇联动点亮 · 抽骨透视与论证脉络', href: '#/read/study?layer=classical', testid: 'home-classical' },
        { label: '结构对比阅读', desc: '6 大论证母模归类 · 2~3 篇同结构照骨对比', href: '#/read/study?layer=compare', testid: 'home-compare' },
        { label: '现代文精读', desc: '全文阅读与反常识妙句批注', href: '#/read/study?layer=modern', testid: 'home-modern' },
        { label: '写作', disabled: true },
      ],
    }),
    h(
      'section',
      { className: 'subject-card is-dormant', 'data-testid': 'home-english' },
      h(
        'div',
        { className: 'subject-head' },
        h(
          'div',
          { className: 'subject-head-main' },
          h('span', { className: 'subject-icon', html: icon('book') }),
          h(
            'div',
            null,
            h('h2', { className: 'subject-title' }, '英语'),
            h('p', { className: 'subject-sub' }, '模块规划中，敬请期待')
          )
        )
      ),
      h('div', { className: 'english-placeholder' }, h('span', null, '筹备中 · 模块规划中，敬请期待'))
    )
  );

  rootEl.appendChild(
    h(
      'div',
      { className: 'container home', 'data-testid': 'home-view' },
      pulse,
      cards
    )
  );

  const offs = [
    bus.on('db:problems-changed', refreshPulse),
    bus.on('db:cards-changed', refreshPulse),
    bus.on('db:reviews-changed', refreshPulse),
    bus.on('db:classical-changed', refreshPulse),
    bus.on('chineseStudy:changed', refreshPulse),
    bus.on('ledger:changed', refreshPulse),
    bus.on('review:changed', refreshPulse),
    bus.on('sync:merged', refreshPulse),
  ];

  return () => {
    disposed = true;
    offs.forEach((off) => off());
  };
}
