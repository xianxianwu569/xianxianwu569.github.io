/**
 * 应用入口：初始化 IndexedDB → 执行一次性清理 → 挂载顶栏 → 启动 Hash 路由
 */
import { db } from './core/db.js';
import { inferSubject } from './core/schema.js';
import { deleteClassicalPassage } from './core/classical.js';
import { initCloudSync, pullFromCloud } from './core/cloud-sync.js';
import { mountTopbar } from './components/topbar.js?v=7';
import { toast } from './components/toast.js';
import { createRouter } from './router.js';
import { renderHomeView } from './views/home.js?v=5';
import { renderUploadView } from './views/upload.js?v=11';
import { renderLearnView } from './views/learn.js?v=10';
import { renderLibraryView } from './views/library/index.js?v=36';
import { renderProblemDetailView } from './views/library/detail.js';
import { renderRetestView } from './views/library/retest.js?v=5';
import { renderReadView } from './views/read/index.js?v=11';
import { renderPassageDetailView } from './views/read/passage.js?v=4';

const CLEANUP_FLAG = 'siyan_cleanup_20261208_v2';
const WRONG_SEED_IDS = new Set([
  'demo-cl-zouji',
  'demo-cl-lianpo',
  'cl-today-20261207-1',
  'cl-today-20261207-2',
  'cl-today-20261207-3',
]);

async function cleanupLegacyDataOnce() {
  try {
    if (localStorage.getItem(CLEANUP_FLAG) === '1') return;
  } catch {}

  const [problems, pastPapers, passages, clPoints] = await Promise.all([
    db.getAll('problems').catch(() => []),
    db.getAll('pastPapers').catch(() => []),
    db.getAll('passages').catch(() => []),
    db.getAll('classicalPoints').catch(() => []),
  ]);

  for (const p of problems) {
    const subj = inferSubject(p);
    if (subj === 'physics' || subj === 'math' || p.isDemo) {
      await db.deleteProblem(p.id).catch(() => {});
    }
  }

  for (const pp of pastPapers) {
    if (pp.subject === 'physics' || pp.subject === 'math' || pp.isBuiltin) {
      await db.delete('pastPapers', pp.id).catch(() => {});
    }
  }

  const deletedPassageIds = new Set();
  for (const ps of passages) {
    if (ps.isDemo || WRONG_SEED_IDS.has(ps.id)) {
      deletedPassageIds.add(ps.id);
      await deleteClassicalPassage(ps.id).catch(() => {});
    }
  }

  for (const pt of clPoints) {
    if (deletedPassageIds.has(pt.passageId)) {
      await db.delete('classicalPoints', pt.id).catch(() => {});
    }
  }

  try {
    localStorage.setItem(CLEANUP_FLAG, '1');
  } catch {}
}

async function boot() {
  const { fallbackMode } = await db.init();
  if (fallbackMode) {
    toast('当前浏览器环境暂不支持 IndexedDB，已自动切换为临时内存存储', 'info', 4000);
  }

  try {
    await cleanupLegacyDataOnce();
    initCloudSync();
  } catch (err) {
    console.warn('[boot]', err);
  }

  const topbarEl = document.getElementById('topbar');
  const viewEl = document.getElementById('view');

  mountTopbar(topbarEl);

  const router = createRouter(viewEl, [
    { pattern: /^\/?$/, render: renderHomeView },
    { pattern: /^\/upload\/?$/, render: renderUploadView },
    { pattern: /^\/learn\/(?<id>[^/]+)\/?$/, render: renderLearnView },
    { pattern: /^\/library\/problem\/(?<id>[^/]+)\/?$/, render: renderProblemDetailView },
    { pattern: /^\/library\/retest\/(?<id>[^/]+)\/?$/, render: renderRetestView },
    { pattern: /^\/library(?:\/(?<tab>[a-z]+))?\/?$/, render: renderLibraryView },
    { pattern: /^\/read\/passage\/(?<id>[^/]+)\/?$/, render: renderPassageDetailView },
    { pattern: /^\/read(?:\/(?<tab>[a-z]+))?\/?$/, render: renderReadView },
  ]);

  router.start();
  pullFromCloud({ force: false }).catch(() => {});
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
