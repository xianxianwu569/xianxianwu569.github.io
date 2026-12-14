/**
 * 全链路 614 张 MinerU 原图与用户上传题图统一解析引擎（纯函数核心）
 *
 * 解决根因：
 * 1. full_md_books.json 中正文引用的是 `./assets/bank/phy_raw/<hash>.jpg`，而实际打包进站点的
 *    614 张高压缩原图位于 `assets/bank/images/<hash>.webp`；
 * 2. 部分题目原图绑定在 `qMeta.images` → `orphanImages` 而不在 `stemImages`；
 * 3. 历史已入库的前台错题（如 `[144] 传送带 · 第六章 机械能`）早期未落库 `stemImages`，
 *    需要按 `sourceBankId` / `[题号]` / 书名页码 / 题干前缀离线只读回查 `reservePool` 自动补全原图。
 */
import { normalizeSubjectKey } from './taxonomy-dictionary.js';

const MD_IMG_RE = /!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
const HTML_IMG_RE = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;

/**
 * 规范化站内图片相对路径：
 * - 将 `./assets/bank/phy_raw/<hash>.jpg` / `assets/bank/math_raw/<hash>.png` 等映射到 `assets/bank/images/<hash>.webp`；
 * - 统一去掉多余前导 `./` 或 `/`，确保在 localhost 与子路径部署下 100% 稳定加载；
 * - 拒绝 `javascript:` 与外域 `http:` 注入（保留安全 `blob:` 与 `data:image/` 本地预览）。
 */
export function normalizeBankImageSrc(rawSrc) {
  const s = String(rawSrc || '').trim();
  if (!s) return '';
  if (/^(?:blob:|data:image\/)/i.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('//')) return '';

  const noLead = s.replace(/^(?:\.\/|\/)+/, '').replace(/\\/g, '/');
  // MinerU 原始引用 `./assets/bank/phy_raw/<64位hex>.jpg` → 已压缩打包的 `assets/bank/images/<64位hex>.webp`
  const rawHashMatch = noLead.match(/(?:^|\/)([0-9a-f]{24,64})\.(?:jpg|jpeg|png|webp|bmp)$/i);
  if (rawHashMatch && /(?:phy_raw|math_raw|raw|images|bank)/i.test(noLead)) {
    return `assets/bank/images/${rawHashMatch[1].toLowerCase()}.webp`;
  }
  return noLead;
}

/**
 * 提取题干或解析文本中残留的 Markdown `![](...)` 与 HTML `<img src="...">` 图片路径并归一化。
 */
export function extractInlineImageRefs(rawText) {
  const txt = String(rawText || '');
  if (!txt) return [];
  const out = [];
  const seen = new Set();
  const push = (rawPath, alt = '') => {
    const src = normalizeBankImageSrc(rawPath);
    if (!src || seen.has(src)) return;
    seen.add(src);
    out.push({ src, name: String(alt || '').trim() || '原题图' });
  };
  let m;
  MD_IMG_RE.lastIndex = 0;
  while ((m = MD_IMG_RE.exec(txt)) !== null) {
    push(m[2], m[1]);
  }
  HTML_IMG_RE.lastIndex = 0;
  while ((m = HTML_IMG_RE.exec(txt)) !== null) {
    push(m[1], '原题图');
  }
  return out;
}

/**
 * 收集一条储备题记录的全部题干原图（完整合并 `stemImages` + `orphanImages`，绝不丢失未在正文匹配的绑定图）。
 */
export function collectReserveStemImages(item) {
  if (!item || typeof item !== 'object') return [];
  const analysisSet = new Set(
    (Array.isArray(item.analysisImages) ? item.analysisImages : [])
      .map((im) => normalizeBankImageSrc(typeof im === 'string' ? im : im?.src))
      .filter(Boolean)
  );
  const candidates = [
    ...(Array.isArray(item.stemImages) ? item.stemImages : []),
    ...(Array.isArray(item.orphanImages) ? item.orphanImages : []),
  ];
  // 兜底：若两者均为空但 images 有图，取非解析图
  const baseList = candidates.length
    ? candidates
    : (Array.isArray(item.images) ? item.images : []).filter((im) => {
        const src = normalizeBankImageSrc(typeof im === 'string' ? im : im?.src);
        return src && !analysisSet.has(src);
      });

  const out = [];
  const seen = new Set();
  for (const im of baseList) {
    const src = normalizeBankImageSrc(typeof im === 'string' ? im : im?.src);
    if (!src || seen.has(src)) continue;
    seen.add(src);
    out.push({
      src,
      name: (typeof im === 'object' && im?.name) ? String(im.name) : '原题图',
      w: typeof im === 'object' ? Number(im?.w) || 0 : 0,
      h: typeof im === 'object' ? Number(im?.h) || 0 : 0,
    });
  }
  return out;
}

function normStemKey(raw) {
  return String(raw || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*\d{1,4}\s*[.、．]?\s*/, '')
    .replace(/[\s，。；：、（）()【】\[\]$\\]/g, '')
    .toLowerCase()
    .slice(0, 26);
}

function extractRawStemForMatch(rec) {
  const sents = rec?.data?.problem?.sentences;
  if (Array.isArray(sents) && sents.length) {
    return sents.map((s) => s?.text || '').join('\n');
  }
  return String(rec?.data?.problem?.ocrText || rec?.ocrText || rec?.stem || '').trim();
}

/**
 * 为任意前台错题/归档题在 `reservePool` 中离线只读回查对应的书本题库条目（支持 `[144]` 题号前缀、sourceBankId、出处页码与题干前缀）。
 */
export function findMatchingReserveItem(rec, reservePool) {
  if (!rec || !Array.isArray(reservePool) || !reservePool.length) return null;
  const data = rec.data || {};
  const ext = rec.mistakeCardExt || data.mistakeCardExt || {};
  const subj = normalizeSubjectKey(rec.subject || data.meta?.subject || data.fingerprint?.subject || '');
  const pool = subj
    ? reservePool.filter((it) => it && normalizeSubjectKey(it.subject || it.fingerprint?.subject) === subj)
    : reservePool;
  const candidates = pool.length ? pool : reservePool;

  const bankId = String(ext.sourceBankId || rec.sourceBankId || '').trim();
  if (bankId) {
    const byId = candidates.find((it) => it && it.id === bankId);
    if (byId) return byId;
  }

  const title = String(rec.title || data.meta?.title || '').trim();
  const source = String(data.meta?.source || rec.source || '').trim();

  // 1. 匹配形如 `[144] 传送带 · 第六章 机械能` 或 `题144` / `第144题`
  const titleQMatch = title.match(/^\[(\d+(?::\d+)?)\]/) || source.match(/(?:第|题)\s*(\d+(?::\d+)?)\s*题?/);
  if (titleQMatch) {
    const qNum = titleQMatch[1];
    const hitByQ = candidates.find((it) => {
      if (!it) return false;
      if (String(it.qKey) === qNum) return true;
      if (String(it.title || '').startsWith(`[${qNum}]`)) return true;
      return false;
    });
    if (hitByQ) return hitByQ;
  }

  // 2. 匹配书名 + 页码 + 题号
  if (source) {
    const hitBySrc = candidates.find((it) => {
      if (!it) return false;
      const lbl = [it.bookName || '', it.printedPage ? `P${it.printedPage}` : '', it.qKey ? `第${it.qKey}题` : ''].filter(Boolean).join(' · ');
      return (
        (lbl && (source === lbl || source.includes(lbl))) ||
        (it.source && (source === it.source || source.includes(it.source))) ||
        (it.bookName && it.printedPage && source.includes(it.bookName) && (source.includes(`P${it.printedPage}`) || source.includes(`第${it.printedPage}页`)))
      );
    });
    if (hitBySrc) return hitBySrc;
  }

  // 3. 题干前缀模糊对齐
  const stemKey = normStemKey(extractRawStemForMatch(rec));
  if (stemKey.length >= 14) {
    const hitByStem = candidates.find((it) => it?.stem && normStemKey(it.stem) === stemKey);
    if (hitByStem) return hitByStem;
  }

  return null;
}

/**
 * 统一解析某道题的全部题干原图（上传原图 + 已存 stemImages + 题库回查原图 + 文本内联图片引用）。
 * 适用于：原题与答案库 / 错题详情页 / 裸题快辨 / A4 打印纸。
 */
export function resolveProblemStemImages(rec, { uploadedImages = [], reservePool = null } = {}) {
  const out = [];
  const seen = new Set();
  const push = (im) => {
    if (!im) return;
    const rawSrc = typeof im === 'string' ? im : im.src || im.url || '';
    const src = normalizeBankImageSrc(rawSrc);
    if (!src || seen.has(src)) return;
    seen.add(src);
    out.push({
      src,
      name: (typeof im === 'object' && im?.name) ? String(im.name) : '原题图',
      imgId: typeof im === 'object' ? String(im.imgId || im.id || '') : '',
    });
  };

  // 1. 用户上传的题干原图（排除 role === 'answer'）
  for (const up of Array.isArray(uploadedImages) ? uploadedImages : []) {
    if (up && up.role !== 'answer') push(up);
  }

  // 2. 记录自身已存的 stemImages / orphanImages
  const ext = rec?.mistakeCardExt || rec?.data?.mistakeCardExt || {};
  for (const im of Array.isArray(ext.stemImages) ? ext.stemImages : []) push(im);
  for (const im of Array.isArray(rec?.stemImages) ? rec.stemImages : []) push(im);
  for (const im of Array.isArray(rec?.orphanImages) ? rec.orphanImages : []) push(im);

  // 3. 离线回查 full_md_books.json 储备池（修复 `[144] 传送带` 等老入库题无图问题）
  if (!out.length && Array.isArray(reservePool) && reservePool.length) {
    const hit = findMatchingReserveItem(rec, reservePool);
    if (hit) {
      for (const im of collectReserveStemImages(hit)) push(im);
    }
  }

  // 4. 兜底解析 ocrText / 题干中的内联 Markdown/HTML 图片语法（映射到 assets/bank/images/*.webp）
  if (!out.length) {
    const rawText = extractRawStemForMatch(rec);
    for (const ref of extractInlineImageRefs(rawText)) push(ref);
  }

  return out;
}
