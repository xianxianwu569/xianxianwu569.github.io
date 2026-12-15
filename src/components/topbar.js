/**
 * V1.5 极简全局顶栏（64px 宣纸毛玻璃吸顶）
 * - 左：思彦自学
 * - 中：首页 / 今日训练（角标） / 认知自测本（角标） / 复盘统计
 * - 右：+ 极速录入 + 设置齿轮（备份、同步与归档均在设置抽屉内）
 * - 390px：中部胶囊转为底部四项导航，零横向溢出。
 */
import { h, clear } from '../core/dom.js';
import { bus } from '../core/bus.js';
import { settings } from '../core/settings.js';
import { db } from '../core/db.js';
import { loadUnifiedLedger } from '../core/weakness-stats.js';
import { computeGlobalCounts } from '../core/train-engine.js';
import { icon } from './icons.js';
import { openSettingsDrawer } from './settings-drawer.js?v=5';
import { openQuickCaptureModal } from './quick-capture-modal.js?v=36';

export const TOPBAR_SPACES = Object.freeze([
  { key: 'home', label: '首页', shortLabel: '首页', href: '#/', iconName: 'home' },
  { key: 'train', label: '今日训练', shortLabel: '训练', href: '#/train', iconName: 'pulse' },
  { key: 'bank', label: '模型错题库', shortLabel: '模型', href: '#/library/bank?subject=physics', iconName: 'book' },
  { key: 'cards', label: '认知自测本', shortLabel: '自测', href: '#/library/cards', iconName: 'clipboard' },
  { key: 'stats', label: '复盘统计', shortLabel: '复盘', href: '#/library/bank?view=stats', iconName: 'chart' },
]);

export function resolveActiveSpace(hash = '') {
  const raw = String(hash || '');
  const path = raw.split('?')[0];
  if (path === '' || path === '#' || path === '#/') return 'home';
  if (path.startsWith('#/train')) return 'train';
  if (path.startsWith('#/library/cards')) return 'cards';
  if (/^#\/library(?:[/#?]|$)/.test(path)) {
    if (raw.includes('view=stats') || path.startsWith('#/library/review')) return 'stats';
    return 'bank';
  }
  return '';
}

export function mountTopbar(rootEl) {
  let trainCount = 0;
  let cardsCount = 0;

  let mobileNav = document.getElementById('mobile-bottom-nav');
  if (!mobileNav && typeof document !== 'undefined' && document.body) {
    mobileNav = h('nav', {
      id: 'mobile-bottom-nav',
      className: 'mobile-bottom-nav no-print',
      'aria-label': '主导航',
    });
    document.body.appendChild(mobileNav);
  }

  async function refreshCount() {
    try {
      const [cards, problems, reviews, passages, classicalPts, ledger] = await Promise.all([
        db.getAll('cards').catch(() => []),
        db.getAll('problems').catch(() => []),
        db.getAll('reviews').catch(() => []),
        db.getAll('passages').catch(() => []),
        db.getAll('classicalPoints').catch(() => []),
        loadUnifiedLedger().catch(() => ({ secondaryWarnings: [] })),
      ]);
      const counts = computeGlobalCounts({
        problems,
        reviews,
        cards,
        passages,
        classicalPoints: classicalPts,
        ledger,
      });
      trainCount = counts.trainBadgeCount;
      cardsCount = counts.cardsBadgeCount;
    } catch {
      trainCount = 0;
      cardsCount = 0;
    }
    render();
  }

  function badgeFor(key) {
    if (key === 'train' && trainCount > 0) {
      return h('span', { className: 'badge badge-warm', 'aria-label': `今日待练 ${trainCount} 项` }, String(trainCount));
    }
    if (key === 'cards' && cardsCount > 0) {
      return h('span', { className: 'badge', 'aria-label': `认知自测本 ${cardsCount} 条` }, String(cardsCount));
    }
    return null;
  }

  function render() {
    const isApi = settings.hasApiKey();
    const activeSpace = resolveActiveSpace(location.hash || '#/');

    clear(rootEl);

    const spaceTabs = h(
      'nav',
      { className: 'topbar-spaces', role: 'navigation', 'aria-label': '主导航' },
      ...TOPBAR_SPACES.map((sp) =>
        h(
          'a',
          {
            href: sp.href,
            className: `space-tab${activeSpace === sp.key ? ' is-active' : ''}`,
            'data-space': sp.key,
            'aria-current': activeSpace === sp.key ? 'page' : null,
          },
          h('span', null, sp.label),
          badgeFor(sp.key)
        )
      )
    );

    const captureBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary quick-capture-btn',
        'data-testid': 'quick-capture-btn',
        title: '智能录入台 (Alt+N)',
        onClick: () => openQuickCaptureModal(),
      },
      h('span', { className: 'qc-plus', 'aria-hidden': 'true' }, '+'),
      h('span', null, '录入')
    );

    const gearBtn = h(
      'button',
      {
        type: 'button',
        className: `gear-btn${isApi ? ' is-api' : ''}`,
        'aria-label': '设置',
        title: '设置 · 备份 / 同步 / 归档',
        onClick: () => openSettingsDrawer(),
      },
      h('span', { html: icon('gear'), style: { display: 'inline-flex' } })
    );

    rootEl.appendChild(
      h(
        'div',
        { className: 'container topbar-inner' },
        h(
          'a',
          { href: '#/', className: 'brand', 'aria-label': '思彦自学首页' },
          h('span', { className: 'brand-mark', html: icon('leaf'), style: { color: '#FCFBF9' } }),
          h('span', null, '思彦自学')
        ),
        spaceTabs,
        h('div', { className: 'topbar-right' }, captureBtn, gearBtn)
      )
    );

    if (mobileNav) {
      clear(mobileNav);
      for (const sp of TOPBAR_SPACES) {
        const isAct = activeSpace === sp.key;
        mobileNav.appendChild(
          h(
            'a',
            {
              href: sp.href,
              className: `mbn-item${isAct ? ' is-active' : ''}`,
              'data-space': sp.key,
              'aria-current': isAct ? 'page' : null,
            },
            h('span', { className: 'mbn-ico', html: icon(sp.iconName) }),
            h('span', { className: 'mbn-txt' }, sp.shortLabel),
            badgeFor(sp.key)
          )
        );
      }
    }
  }

  const onGlobalKey = (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && String(e.key || '').toLowerCase() === 'n') {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      openQuickCaptureModal();
    }
  };
  document.addEventListener('keydown', onGlobalKey);

  bus.on('settings:change', render);
  bus.on('db:problems-changed', refreshCount);
  bus.on('db:cards-changed', refreshCount);
  bus.on('db:reviews-changed', refreshCount);
  bus.on('db:classical-changed', refreshCount);
  bus.on('chineseStudy:changed', refreshCount);
  bus.on('ledger:changed', refreshCount);
  bus.on('review:changed', refreshCount);
  bus.on('sync:merged', refreshCount);
  window.addEventListener('hashchange', render);

  render();
  refreshCount();
}
