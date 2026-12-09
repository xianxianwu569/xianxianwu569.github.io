/**
 * 「帮我梳理」四大闭环中心外壳（APP_SPEC §9）
 * 顶部四大子标签页：我的题库 / 5 轮过关复习 / 认知自测本 / 我的知识库
 * 并提供全站 JSON 备份导出 / 导入（防换设备丢数据）。
 */
import { h, clear } from '../../core/dom.js';
import { db } from '../../core/db.js';
import { countDue } from '../../core/review.js';
import { countClassicalDue } from '../../core/classical.js';
import { excludeReserveDerived, foregroundOnly } from '../../core/review-enroll.js';
import { downloadJSON, dateStamp } from '../../core/download.js';
import { icon } from '../../components/icons.js';
import { toast } from '../../components/toast.js';
import { openModal } from '../../components/modal.js';
import { renderBankTab } from './bank.js?v=16';
import { renderReviewTab } from './review.js?v=12';
import { renderCardsTab } from './cards.js?v=17';

const TABS = [
  { key: 'bank', label: '错题与同类练' },
  { key: 'review', label: '4 轮过关复习' },
  { key: 'cards', label: '认知自测本' },
];

export async function renderLibraryView(rootEl, { tab } = {}) {
  const active = TABS.some((t) => t.key === tab) ? tab : 'bank';
  let tabCleanup = null;
  let disposed = false;

  const tabNav = h('nav', { className: 'lib-tabs', role: 'tablist', 'aria-label': '帮我梳理' });

  async function refreshCounts() {
    if (disposed) return;
    const [probDue, clStats, cards, problems, clN] = await Promise.all([
      countDue(),
      countClassicalDue().catch(() => ({ spacedDue: 0 })),
      db.getAll('cards').catch(() => []),
      db.getAll('problems').catch(() => []),
      db.count('classicalPoints').catch(() => 0),
    ]);
    // 后台储备题（isReserve: true）及其衍生卡片不计入前台统计
    const cardsN = excludeReserveDerived(cards, problems).length;
    const bankN = foregroundOnly(problems).length;
    const counts = {
      bank: bankN,
      review: probDue + clStats.spacedDue,
      cards: cardsN + clN,
    };
    clear(tabNav);
    for (const t of TABS) {
      tabNav.appendChild(
        h(
          'a',
          { href: `#/library/${t.key}`, role: 'tab', className: 'lib-tab', 'aria-selected': String(t.key === active), 'data-tab': t.key },
          t.label,
          counts[t.key] > 0 ? h('span', { className: `badge${t.key === 'review' ? ' badge-warm' : ''}` }, String(counts[t.key])) : null
        )
      );
    }
  }

  await refreshCounts();

  const content = h('div', { className: 'lib-content', 'data-testid': 'lib-content' });
  const importInput = h('input', { type: 'file', accept: '.json,application/json', className: 'sr-only', 'data-testid': 'backup-input' });

  async function mountTab() {
    if (typeof tabCleanup === 'function') tabCleanup();
    tabCleanup = null;
    clear(content);
    const ctx = { rerender: mountTab, refreshCounts };
    const fn = { bank: renderBankTab, review: renderReviewTab, cards: renderCardsTab }[active];
    const cleanup = await fn(content, ctx);
    if (disposed) {
      if (typeof cleanup === 'function') cleanup();
      return;
    }
    tabCleanup = cleanup;
  }

  async function doExport() {
    try {
      const dump = await db.exportAll();
      downloadJSON(dump, `bojian-backup-${dateStamp()}.json`);
      const n = Object.values(dump.stores).reduce((a, l) => a + l.length, 0);
      toast(`已导出全站备份（${n} 条记录，含原图；不含 API Key）`, 'ok', 3600);
    } catch (err) {
      console.error('[export]', err);
      toast(`导出失败：${err?.message || err}`, 'err');
    }
  }

  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file) return;
    let dump;
    try {
      dump = JSON.parse(await file.text());
      if (!dump?.stores) throw new Error('不是思彦自学台备份文件（缺少 stores 字段）');
    } catch (err) {
      toast(`备份文件无效：${err.message}`, 'err', 4500);
      return;
    }
    const total = Object.values(dump.stores).reduce((a, l) => a + (Array.isArray(l) ? l.length : 0), 0);
    openModal({
      title: '导入全站备份？（只并集、不覆盖）',
      body: h('p', { className: 'muted', style: { fontSize: '14px' } }, `备份「${file.name}」包含 ${total} 条记录。将与本机现有数据按 ID 逐条并集合并：只增不减，不会删除本机任何已有记录；同 ID 冲突时保留较新版本并尽量保留非空字段。`),
      actions: [
        { label: '取消', variant: 'btn-outline' },
        {
          label: '确认合并导入',
          variant: 'btn-primary',
          onClick: async () => {
            try {
              // 【铁律】导入 = 并集合并，永不覆盖、永不清空
              const stats = await db.importAll(dump);
              const n = Object.values(stats).reduce((a, s) => a + (s?.total || 0), 0);
              toast(`合并导入完成，当前共 ${n} 条记录（未删除任何本地数据）`, 'ok');
              location.reload();
            } catch (err) {
              console.error('[import]', err);
              toast(`导入失败：${err?.message || err}`, 'err', 5000);
            }
          },
        },
      ],
    });
  });

  const page = h(
    'div',
    { className: 'container lib-page' },
    h(
      'div',
      { className: 'page-head' },
      h('a', { href: '#/', className: 'back-link' }, h('span', { html: icon('arrowLeft'), style: { display: 'inline-flex' } }), '返回首页'),
      h(
        'div',
        { className: 'row' },
        h('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'backup-export', onClick: doExport }, '导出全站备份'),
        h('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'backup-import', onClick: () => importInput.click() }, '导入备份'),
        h('a', { href: '#/upload', className: 'btn btn-primary btn-sm' }, '+ 录入新题')
      )
    ),
    h('div', { className: 'lib-title' }, h('h1', null, '帮我梳理'), h('p', null, '错题库按模型归档、同类题一二三阶进阶训练、4 轮间隔复习与认知自测本，数据存于本机。')),
    tabNav,
    importInput,
    content
  );

  rootEl.appendChild(page);
  await mountTab();

  return () => {
    disposed = true;
    if (typeof tabCleanup === 'function') tabCleanup();
  };
}
