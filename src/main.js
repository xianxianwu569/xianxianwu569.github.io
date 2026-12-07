/**
 * 应用入口：初始化 IndexedDB → 灌入 2 道公开示范题 → 挂载顶栏 → 启动 Hash 路由
 */
import { db } from './core/db.js';
import { seedDemosToDB } from './data/demos/index.js';
import { seedPastPapersToDB } from './core/past-papers.js';
import { seedClassicalDemo } from './core/classical.js';
import { mountTopbar } from './components/topbar.js?v=5';
import { toast } from './components/toast.js';
import { createRouter } from './router.js';
import { renderHomeView } from './views/home.js?v=4';
import { renderUploadView } from './views/upload.js?v=5';
import { renderLearnView } from './views/learn.js?v=10';
import { renderLibraryView } from './views/library/index.js?v=33';
import { renderProblemDetailView } from './views/library/detail.js';
import { renderRetestView } from './views/library/retest.js?v=5';
import { renderReadView } from './views/read/index.js?v=12';
import { renderPassageDetailView } from './views/read/passage.js?v=4';

async function boot() {
  const { fallbackMode } = await db.init();
  if (fallbackMode) {
    toast('当前浏览器环境暂不支持 IndexedDB，已自动切换为临时内存存储', 'info', 4000);
  }

  try {
    await Promise.all([seedDemosToDB(), seedPastPapersToDB(), seedClassicalDemo()]);
  } catch (err) {
    console.error('[seedDemos]', err);
    toast('示范题加载失败，请确认使用本地 HTTP 服务打开本站', 'err', 5000);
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
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
