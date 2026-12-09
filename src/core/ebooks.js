/**
 * 云端教辅与电子练习册书架（大 PDF 放云端 / 按需打开，单题进本地题库）
 * - 元数据保存在 localStorage（零 IndexedDB 升级阻塞），并随全站备份导出/导入
 * - 已预置用户上传的两本核心方法论手册（位于 assets/docs/，仅点击阅读时按需加载）
 */
import { uid } from './dom.js';

const STORAGE_KEY = 'siyan-ebooks-v1';

const BUILTIN_EBOOKS = [
  {
    id: 'ebook-physics-handbook',
    subject: 'physics',
    category: '方法论与模型手册',
    title: '《高考物理应试工程手册》（桶哥 · 340 页）',
    url: './assets/docs/physics-handbook.pdf',
    hostType: '随站静态托管（可替换为云端直链）',
    sizeHint: '3.3 MB',
    tags: ['三轴分解', '过程切分', '工具决策树', '25大模型库', '实验与图像', '错题四格卡'],
    note: '十三年 729 道高考物理真题逐题标注底座：前 4 大主角模型（导轨棒 / 磁场圆周 / 碰撞 / 电场偏转）占大题 54%。',
    isBuiltin: true,
    createdAt: 1700000001000,
  },
  {
    id: 'ebook-math-guide',
    subject: 'math',
    category: '方法论与解题手册',
    title: '《数学解题大法》（终稿）',
    url: './assets/docs/math-guide.pdf',
    hostType: '随站静态托管（可替换为云端直链）',
    sizeHint: '2.2 MB',
    tags: ['触发信号表', 'A/B/C三病诊断', '决策链回写', '60秒裸题检索', '4轮间隔复习'],
    note: '以“锚点翻译 + 工具箱选刀 + 止损红线 + 四类错因处方”重构高中数学错题采集与复习闭环。',
    isBuiltin: true,
    createdAt: 1700000002000,
  },
];

function readRaw() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : null;
  } catch {
    return null;
  }
}

function writeRaw(list) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* ignore quota errors */
  }
}

export function getEbooks() {
  const stored = readRaw();
  if (!stored) {
    writeRaw(BUILTIN_EBOOKS);
    return [...BUILTIN_EBOOKS];
  }
  const byId = new Map(stored.map((b) => [b.id, b]));
  let changed = false;
  for (const bi of BUILTIN_EBOOKS) {
    if (!byId.has(bi.id)) {
      stored.unshift(bi);
      changed = true;
    }
  }
  if (changed) writeRaw(stored);
  return stored.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export function saveEbook({
  id = null,
  subject = 'physics',
  category = '电子教辅 / 练习册',
  title = '',
  url = '',
  hostType = '云端链接',
  sizeHint = '',
  tags = [],
  note = '',
} = {}) {
  const list = getEbooks();
  const cleanTags = Array.isArray(tags)
    ? tags.filter(Boolean)
    : String(tags || '')
        .split(/[,，、;\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
  const cleanUrl = String(url || '').trim();
  const inferredHost =
    hostType && hostType !== '云端链接'
      ? hostType
      : cleanUrl.startsWith('./')
        ? '随站静态托管'
        : /drive\.google|docs\.google/i.test(cleanUrl)
          ? 'Google Drive'
          : /r2\.dev|cloudflare/i.test(cleanUrl)
            ? 'Cloudflare R2'
            : /aliyuncs|oss/i.test(cleanUrl)
              ? '阿里云 OSS'
              : /myqcloud|cos/i.test(cleanUrl)
                ? '腾讯云 COS'
                : /pan\.baidu|quark|aliyundrive|alipan/i.test(cleanUrl)
                  ? '网盘分享'
                  : '云端外链';

  const idx = id ? list.findIndex((x) => x.id === id) : -1;
  if (idx >= 0) {
    list[idx] = {
      ...list[idx],
      subject,
      category: String(category || '').trim() || list[idx].category,
      title: String(title || '').trim() || list[idx].title,
      url: cleanUrl || list[idx].url,
      hostType: inferredHost,
      sizeHint: String(sizeHint || '').trim(),
      tags: cleanTags,
      note: String(note || '').trim(),
      updatedAt: Date.now(),
    };
    writeRaw(list);
    return list[idx];
  }

  const rec = {
    id: uid('ebook'),
    subject,
    category: String(category || '').trim() || '电子教辅 / 练习册',
    title: String(title || '').trim() || '未命名电子资料',
    url: cleanUrl,
    hostType: inferredHost,
    sizeHint: String(sizeHint || '').trim(),
    tags: cleanTags,
    note: String(note || '').trim(),
    isBuiltin: false,
    createdAt: Date.now(),
  };
  list.unshift(rec);
  writeRaw(list);
  return rec;
}

export function exportEbooksSnapshot() {
  return getEbooks();
}

/**
 * 导入电子书快照。
 * 【铁律】默认走并集合并（只并集、不覆盖较新的本地条目）；
 * 仅当调用方**已完成并集合并**、传入的是「本地 ∪ 云端」的完整结果时，
 * 才用 writeMerged: true 整表写回。严禁把未经合并的原始云端数组传进来。
 */
export function importEbooksSnapshot(arr, { writeMerged = false } = {}) {
  if (!Array.isArray(arr)) return 0;
  if (writeMerged) {
    const clean = arr.filter((item) => item && item.id && item.title);
    writeRaw(clean);
    return clean.length;
  }
  const cur = getEbooks();
  const map = new Map(cur.map((b) => [b.id, b]));
  let n = 0;
  for (const item of arr) {
    if (!item || !item.id || !item.title) continue;
    const local = map.get(item.id);
    if (!local) {
      map.set(item.id, item);
    } else {
      const lt = local.updatedAt || local.createdAt || 0;
      const rt = item.updatedAt || item.createdAt || 0;
      map.set(item.id, rt > lt ? { ...local, ...item } : { ...item, ...local });
    }
    n++;
  }
  writeRaw([...map.values()]);
  return n;
}

/**
 * 【显式删除】写墓碑 + 移除；墓碑由 db 层统一管理，随同步上传
 */
export async function deleteEbook(id) {
  const { db } = await import('./db.js');
  await db.addTombstone('ebooks', id);
  const list = getEbooks().filter((b) => b.id !== id);
  writeRaw(list);
}
