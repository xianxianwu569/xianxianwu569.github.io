/**
 * 应用入口：初始化 IndexedDB → 挂载顶栏 → 启动 Hash 路由
 *
 * 【双设备绝对防丢铁律】
 * 原「一次性自动清理旧数据」（cleanupLegacyDataOnce）已彻底移除：
 * 它会在启动时自动物理删除物理/数学题目与示范文言文，属于被铁律禁止的
 * 「自动逻辑删除用户题目」。现在启动流程不做任何删除。
 */
import { db } from './core/db.js';
import { initCloudSync, pullFromCloud } from './core/cloud-sync.js';
import { backfillFourRoundReview } from './core/review-backfill.js';
import { mountTopbar } from './components/topbar.js?v=27';
import { toast } from './components/toast.js';
import { createRouter } from './router.js';
import { renderHomeView } from './views/home.js?v=19';
import { renderTrainView } from './views/train/index.js?v=27';
import { renderUploadView } from './views/upload.js?v=12';
import { renderLearnView } from './views/learn.js?v=10';
import { renderLibraryView } from './views/library/index.js?v=56';
import { renderProblemDetailView } from './views/library/detail.js?v=24';
import { renderMasterAnatomyView } from './views/library/master-anatomy.js?v=5';
import { renderRetestView } from './views/library/retest.js?v=6';
import { renderReadView } from './views/read/index.js?v=13';
import { renderChineseStudyRoomView } from './views/read/study-room.js?v=39';

async function boot() {
  const { fallbackMode } = await db.init();
  if (fallbackMode) {
    toast('当前浏览器环境暂不支持 IndexedDB，已自动切换为临时内存存储', 'info', 4000);
  }

  try {
    initCloudSync();
    // 存量前台题四轮复习补录（只增不改、幂等）：补齐缺失的复习记录与入队标记。
    // 放在 initCloudSync() 之后，写入会触发「先拉后推」的安全上传。
    await backfillFourRoundReview().catch((err) => console.warn('[backfill]', err));
  } catch (err) {
    console.warn('[boot]', err);
  }

  const topbarEl = document.getElementById('topbar');
  const viewEl = document.getElementById('view');

  mountTopbar(topbarEl);

  const router = createRouter(viewEl, [
    { pattern: /^\/?$/, render: renderHomeView },
    { pattern: /^\/train(?:\/(?<mode>[a-z0-9_-]+))?\/?$/, render: renderTrainView },
    { pattern: /^\/upload\/?$/, render: renderUploadView },
    { pattern: /^\/learn\/(?<id>[^/]+)\/?$/, render: renderLearnView },
    { pattern: /^\/library\/problem\/(?<id>[^/]+)\/?$/, render: renderProblemDetailView },
    { pattern: /^\/library\/master\/(?<id>[^/]+)\/?$/, render: renderMasterAnatomyView },
    { pattern: /^\/library\/retest\/(?<id>[^/]+)\/?$/, render: renderRetestView },
    { pattern: /^\/library(?:\/(?<tab>[a-z]+))?\/?$/, render: renderLibraryView },
    { pattern: /^\/read\/study\/?$/, render: renderChineseStudyRoomView },
    { pattern: /^\/read\/compare\/?$/, render: renderChineseStudyRoomView },
    { pattern: /^\/read\/passage\/(?<id>[^/]+)\/?$/, render: renderChineseStudyRoomView },
    { pattern: /^\/read(?:\/(?<tab>[a-z]+))?\/?$/, render: renderReadView },
  ]);

  router.start();
  // 启动时与云端做一次并集合并（不清空本地任何数据）
  pullFromCloud({ force: false, silent: true }).catch(() => {});
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
