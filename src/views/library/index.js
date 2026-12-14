/**
 * 「模型错题库 / 认知自测本 / 复盘统计」统一路由外壳（V1.7 去套娃定稿）
 * - 彻底删除模型错题库内多余的「4 轮过关复习」「认知自测本」二级套娃选项卡；
 * - 支持显式单科参数（?subject=math / ?subject=physics）与双视图（错题攻克 | 原题与答案库），动态呈现清晰单科标题。
 */
import { h, clear } from '../../core/dom.js';
import { icon } from '../../components/icons.js';
import { renderModelBankTab } from './model-bank.js?v=25';
import { renderReviewTab } from './review.js?v=16';
import { renderCardsTab } from './cards.js?v=30';

function parseQuery() {
  const raw = String(location.hash || '');
  const idx = raw.indexOf('?');
  if (idx < 0) return {};
  const params = new URLSearchParams(raw.slice(idx + 1));
  const out = {};
  for (const [k, v] of params.entries()) out[k] = v;
  return out;
}

export async function renderLibraryView(rootEl, { tab } = {}) {
  const query = parseQuery();
  const initialOpenSource = tab === 'source' || tab === 'kb' || query.view === 'source' || query.openKb === '1';
  const active = ['bank', 'review', 'cards'].includes(tab) ? tab : 'bank';
  let tabCleanup = null;
  let disposed = false;

  const isStatsView = active === 'bank' && query.view === 'stats';
  const initSubj = query.subject === 'math' ? 'math' : 'physics';

  const headingTitleEl = h('h1', { 'data-testid': 'lib-page-heading' });
  const headingSubEl = h('p', null);

  function updateHeading({ subject = initSubj, viewMode = initialOpenSource ? 'source' : 'mistakes' } = {}) {
    const subjLabel = subject === 'math' ? '数学' : '物理';
    if (isStatsView) {
      headingTitleEl.textContent = '复盘统计';
      headingSubEl.textContent = '聚焦薄弱模型预警、C 类动作与计算失误分类计次及近 14 天趋势分析。';
      return;
    }
    if (active === 'cards') {
      headingTitleEl.textContent = '认知自测本';
      headingSubEl.textContent = '4 轮记忆轨总卡片库：收纳物理与数学 A 类概念公式、语文文言核心考点，按 1 / 3 / 7 / 15 天记忆轨安排复刷。';
      return;
    }
    if (active === 'review') {
      headingTitleEl.textContent = '4 轮过关复习';
      headingSubEl.textContent = '按 1 / 3 / 7 / 15 天记忆轨与 1 / 7 / 30 天检索轨自动排期复刷，支持随时撤销与回退。';
      return;
    }
    if (viewMode === 'source') {
      headingTitleEl.textContent = `${subjLabel} · 原题与答案库`;
      headingSubEl.textContent = `无损整合${subjLabel}书本题库与个人自录题，完整呈现高清原图与折叠原书解析，支持一键入错题本、补图改答案与勾选出 A4 纸。`;
      return;
    }
    headingTitleEl.textContent = `${subjLabel} · 模型错题库`;
    headingSubEl.textContent = `严格按${subjLabel}单科两级模型目录分层归档，支持四格决策卡、逐行遮罩与按需开启五步深析工作台。`;
  }

  updateHeading({ subject: initSubj, viewMode: initialOpenSource ? 'source' : 'mistakes' });

  const content = h('div', { className: 'lib-content', 'data-testid': 'lib-content' });

  async function mountTab() {
    if (typeof tabCleanup === 'function') tabCleanup();
    tabCleanup = null;
    clear(content);
    const ctx = {
      rerender: mountTab,
      refreshCounts: () => {},
      initialOpenSource,
      onHeadingChange: updateHeading,
    };
    const fn = { bank: renderModelBankTab, review: renderReviewTab, cards: renderCardsTab }[active];
    const cleanup = await fn(content, ctx);
    if (disposed) {
      if (typeof cleanup === 'function') cleanup();
      return;
    }
    tabCleanup = cleanup;
  }

  const page = h(
    'div',
    { className: 'container lib-page' },
    h(
      'div',
      { className: 'page-head' },
      h('a', { href: '#/', className: 'back-link' }, h('span', { html: icon('arrowLeft'), style: { display: 'inline-flex' } }), '返回首页')
    ),
    h('div', { className: 'lib-title' }, headingTitleEl, headingSubEl),
    content
  );

  rootEl.appendChild(page);
  await mountTab();

  return () => {
    disposed = true;
    if (typeof tabCleanup === 'function') tabCleanup();
  };
}
