/**
 * 首页导航枢纽
 * 1. Hero 首屏宣言区（双行大号衬线粗体 + 副文案）
 * 2. 三大功能入口卡片（教我做题 / 帮我梳理[带今日待复习角标] / 带我精读）
 */
import { h } from '../core/dom.js';
import { db } from '../core/db.js';
import { icon } from '../components/icons.js';
import { isDue } from '../core/review.js';
import { countClassicalDue } from '../core/classical.js';
import { excludeReserveDerived } from '../core/review-enroll.js';

export async function renderHomeView(rootEl) {
  const [reviews, problems, classicalStats] = await Promise.all([
    db.getAll('reviews').catch(() => []),
    db.getAll('problems').catch(() => []),
    countClassicalDue().catch(() => ({ day0Due: 0, spacedDue: 0 })),
  ]);
  // 后台储备题的复习计划不计入「今日待复习」角标
  const dueCount = excludeReserveDerived(reviews, problems).filter((r) => isDue(r)).length + classicalStats.spacedDue;

  // 1. Hero 首屏宣言区
  const hero = h(
    'section',
    { className: 'hero' },
    h(
      'div',
      { className: 'hero-eyebrow' },
      h('span', { className: 'dot', 'aria-hidden': 'true' }),
      '纯前端 · 暖纸质教研讲义 · 零后端隐私留存本机'
    ),
    h(
      'h1',
      { className: 'hero-title' },
      '自学卡住了，',
      h('br'),
      '就来',
      h('em', null, '学明白。')
    ),
    h(
      'p',
      { className: 'hero-sub' },
      '从一道题、一个知识点或一篇文章开始，跟着讲解，看懂每一步的依据。'
    )
  );

  // 2. 三大功能入口卡片
  const entries = h(
    'section',
    { className: 'entries', 'aria-label': '核心功能入口' },
    h(
      'a',
      { href: '#/upload', className: 'entry' },
      h('span', { className: 'entry-icon', html: icon('pen') }),
      h(
        'div',
        null,
        h('div', { className: 'entry-title' }, '教我做题'),
        h('p', { className: 'entry-desc' }, '拍照或粘贴题目，全学科自动分科，跟着动态图与讲解看懂关键一步。')
      ),
      h('span', { className: 'entry-arrow', html: icon('arrowRight') })
    ),
    h(
      'a',
      { href: '#/library', className: 'entry' },
      h('span', { className: 'entry-icon is-apricot', html: icon('list') }),
      h(
        'div',
        null,
        h(
          'div',
          { className: 'entry-title' },
          '帮我梳理',
          dueCount > 0
            ? h('span', { className: 'pill pill-apricot', style: { height: '22px', fontSize: '11.5px' } }, `今日待复习 ${dueCount} 题`)
            : null
        ),
        h('p', { className: 'entry-desc' }, '把做过的题按知识点和方法串起来，复习有重点。')
      ),
      h('span', { className: 'entry-arrow', html: icon('arrowRight') })
    ),
    h(
      'a',
      { href: '#/read', className: 'entry', 'data-testid': 'entry-read' },
      h('span', { className: 'entry-icon', html: icon('book') }),
      h(
        'div',
        null,
        h(
          'div',
          { className: 'entry-title' },
          '带我精读',
          classicalStats.day0Due > 0
            ? h('span', { className: 'pill pill-apricot', style: { height: '22px', fontSize: '11.5px' } }, `当天待快刷 ${classicalStats.day0Due} 条`)
            : h('span', { className: 'pill pill-pine', style: { height: '22px', fontSize: '11px' } }, '文言文排雷')
        ),
        h('p', { className: 'entry-desc' }, '文言文拍照排查、挑选收集与当天快刷；后续 1/3/7/15 天自动进入「4 轮复习 · 语文」。')
      ),
      h('span', { className: 'entry-arrow', html: icon('arrowRight') })
    )
  );

  const foot = h(
    'footer',
    { className: 'home-foot' },
    h('span', null, '思彦自学台 · 全学科互动自学平台（物理 / 数学 / 英语 / 语文 · 通用动态图形内核）'),
    h('a', { href: 'dev/visual-gallery.html', target: '_blank', rel: 'noopener' }, '查看 15 类全学科交互动图模板自检页 ↗')
  );

  rootEl.appendChild(h('div', { className: 'container home' }, hero, entries, foot));
  return () => {};
}
