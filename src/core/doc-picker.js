/**
 * 「从已有文档选取」统一三步（选书 → 起止页码 → 选具体哪一题）核心纯函数
 *
 * 四科共用（物理 / 数学 / 文言文 / 现代文），全部在前端运行时只读解析：
 * - 物理 / 数学：读取 `full_md_books.json` 中书目 `questionMeta`，并**按页精确**反查
 *   题干 / 解析 / 原图 / 页码 / 题号（修正旧储备池按题号全局碰撞导致的页码错位）；
 * - 语文（文言文 / 现代文）：按 `pages[]` 列出区间内的具体篇目（选段）与可选题目，
 *   支持「提取该页码范围全文」作为整篇精读快捷入口。
 *
 * 【红线】绝不写入 full_md_books.json、绝不回写 bookPackages、绝不触碰 614 张原图。
 */
import { normalizeSubjectKey } from './schema.js';
import {
  RESERVE_SOURCE_TYPE,
  isDegenerateSkeleton,
  parseQuestionKey,
  splitPageIntoQuestions,
  splitStemAndAnalysis,
  normalizeReserveImages,
} from './reserve-bank.js';

/* ==================== 学科归类（优先读文档自带 subject 字段，缺省按书名关键词） ==================== */

/** 语文类关键词 */
const CHINESE_NAME_RE = /语文|陈焕文|文言|散文|阅读|古诗文|现代文|诗歌|写作|名著/;
/** 数学类关键词 */
const MATH_NAME_RE = /数学|数心引力|新高掌|导数|圆锥曲线|函数|数列|概率|立体几何|解析几何|三角|向量|不等式|复数|集合/;
/** 物理类关键词 */
const PHYSICS_NAME_RE = /物理|经典名题|力学|电磁|热学|光学|原子|电路|运动学|能量|动量|电场|磁场|机械能/;

/**
 * 归类一本书的学科标准键（physics / math / chinese / english）。
 * 优先信任文档自带的 `subject` 字段；缺省或无法识别时按书名关键词精准归类；
 * 仍无法识别时按物理兜底（与既有 reserve-bank 默认口径一致）。
 */
export function classifyBookSubject(book) {
  const s = normalizeSubjectKey(book?.subject);
  if (s === 'physics' || s === 'math' || s === 'chinese' || s === 'english') return s;
  const name = String(book?.bookName || book?.name || '');
  if (CHINESE_NAME_RE.test(name)) return 'chinese';
  if (MATH_NAME_RE.test(name)) return 'math';
  if (PHYSICS_NAME_RE.test(name)) return 'physics';
  return 'physics';
}

/** 智能录入台学科切页 → 书目学科标准键（文言文 / 现代文都归语文） */
const SUBJECT_TAB_TO_BOOK = Object.freeze({
  physics: 'physics',
  math: 'math',
  classical: 'chinese',
  modern: 'chinese',
  english: 'english',
});

export function subjectTabToBookSubject(tab) {
  return SUBJECT_TAB_TO_BOOK[tab] || 'physics';
}

/**
 * 严格按当前学科切页过滤书目（杜绝跨科混排）。
 * @param {Array<object>} books
 * @param {string} tab  'physics' | 'math' | 'classical' | 'modern'
 */
export function getBooksForSubjectTab(books, tab) {
  const want = subjectTabToBookSubject(tab);
  return (Array.isArray(books) ? books : []).filter((b) => b && classifyBookSubject(b) === want);
}

/* ==================== 页码区间解析（单页 / 多页 / 越界收拢） ==================== */

/**
 * 计算一本书的有效印刷页范围。
 * @returns {{min: number, max: number, total: number}}
 */
export function getBookPageBounds(book) {
  const nums = (book?.pages || [])
    .map((p) => Number(p?.printedPage))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (!nums.length) return { min: 1, max: 1, total: 0 };
  return { min: Math.min(...nums), max: Math.max(...nums), total: nums.length };
}

/**
 * 把「起始页 / 结束页」两个输入解析为有效区间：
 * - 只填起始页 → 按单页处理（结束页 = 起始页）；
 * - 只填结束页 → 同样按单页处理；
 * - 越界页码 → 收拢到有效范围，并打上 clamped 标记供 UI 提示。
 * @returns {{ok: boolean, reason?: string, start?: number, end?: number, min: number, max: number, clamped?: boolean}}
 */
export function resolvePageRange(book, startInput, endInput) {
  const { min, max } = getBookPageBounds(book);
  const sRaw = String(startInput ?? '').trim();
  const eRaw = String(endInput ?? '').trim();
  const s = Number(sRaw);
  const e = Number(eRaw);
  const hasStart = sRaw !== '' && Number.isFinite(s) && s > 0;
  const hasEnd = eRaw !== '' && Number.isFinite(e) && e > 0;
  if (!hasStart && !hasEnd) {
    return { ok: false, reason: 'empty', min, max };
  }
  const start = hasStart ? s : e;
  const end = hasEnd ? e : s;
  const rawLo = Math.min(start, end);
  const rawHi = Math.max(start, end);
  const lo = Math.max(min, Math.min(max, rawLo));
  const hi = Math.max(min, Math.min(max, rawHi));
  const clamped = lo !== rawLo || hi !== rawHi;
  return { ok: true, start: lo, end: hi, min, max, clamped };
}

/* ==================== 物理 / 数学：按页精确反查题目 ==================== */

function baseNameOf(src) {
  return String(src || '')
    .split(/[\\/]/)
    .pop()
    .replace(/\.[^.]+$/, '');
}

/**
 * 建立「题号 → 首个出现印刷页」反查表（物理题号如 "001"/"100"）。
 */
export function buildQuestionPageMap(book) {
  const map = new Map();
  for (const pg of book?.pages || []) {
    for (const qn of pg.questions || []) {
      const k = String(qn).trim();
      if (k && !map.has(k)) map.set(k, Number(pg.printedPage));
    }
  }
  return map;
}

/**
 * 把一个 questionMeta 条目规范化为「页码 / 题号正确」的储备题条目。
 * 与 reserve-bank.normalizeReserveItem 对齐，但修正了数学题按全局题号碰撞导致的页码/题干错位。
 */
export function normalizeBookQuestion(qKey, qMeta, book, pageByNum, pageByPrinted) {
  const fp = qMeta?.fingerprint;
  if (!fp || typeof fp !== 'object') return null;

  const { page, num } = parseQuestionKey(qKey);
  // 数学键「页:题」自带页码；物理纯题号键需从 pages[].questions 反查（注意 Number(null) === 0，须显式判空）
  let printedPage = Number.isFinite(Number(page)) && Number(page) > 0 ? Number(page) : null;
  if (printedPage == null) printedPage = pageByNum?.get(num) ?? null;
  if (printedPage == null || printedPage <= 0) return null;

  // 按页精确切题，拿题干 / 解析（避免同题号跨页串题）
  const pg = pageByPrinted?.get(printedPage) || null;
  let stem = '';
  let analysis = '';
  let stemRefs = [];
  let analysisRefs = [];
  if (pg) {
    const { blocks, pre } = splitPageIntoQuestions(pg.bodyText, pg.questions || []);
    const blk = blocks.find((b) => String(b.num).trim() === num);
    const joined = [...pre, ...(blk ? blk.lines : [])].join('\n');
    const sp = splitStemAndAnalysis(joined);
    stem = sp.stem;
    analysis = sp.analysis;
    stemRefs = sp.stemRefs;
    analysisRefs = sp.analysisRefs;
  }

  const images = normalizeReserveImages(qMeta.images);
  const byName = new Map(images.map((im) => [baseNameOf(im.src), im]));
  const claimed = new Set();
  const pick = (list) => {
    const out = [];
    for (const n of list || []) {
      const key = baseNameOf(n);
      if (claimed.has(key)) continue;
      const im = byName.get(key);
      if (!im) continue;
      claimed.add(key);
      out.push(im);
    }
    return out;
  };
  const stemImages = pick(stemRefs);
  const analysisImages = pick(analysisRefs);
  const orphanImages = images.filter((im) => !claimed.has(baseNameOf(im.src)));

  const difficulty = Number(fp.difficulty);
  const subject = normalizeSubjectKey(fp.subject || book?.subject) || 'physics';
  const rawSkeleton = String(fp.skeleton || '').trim();

  return {
    id: String(qMeta.id || `${book?.id || 'book'}-${qKey}`),
    qKey: String(qKey),
    bookId: book?.id || '',
    bookName: book?.bookName || '',
    subject,
    title: String(qMeta.title || '').trim() || `储备题 ${qKey}`,
    source: String(qMeta.source || '').trim() || book?.bookName || '',
    sourceType: RESERVE_SOURCE_TYPE,
    isReserve: true,
    stem,
    analysis,
    printedPage,
    hasStem: Boolean(stem),
    images,
    stemImages,
    analysisImages,
    orphanImages,
    vectorSvg: qMeta.vectorSvg || null,
    fingerprint: {
      subject,
      leadModel: String(fp.leadModel || '').trim(),
      supportModels: Array.isArray(fp.supportModels) ? fp.supportModels.map((x) => String(x || '').trim()).filter(Boolean) : [],
      subPattern: String(fp.subPattern || '').trim(),
      tools: Array.isArray(fp.tools) ? fp.tools.map((x) => String(x || '').trim()).filter(Boolean) : [],
      pitfalls: Array.isArray(fp.pitfalls) ? fp.pitfalls.map((x) => String(x || '').trim()).filter(Boolean) : [],
      triggerSignals: Array.isArray(fp.triggerSignals) ? fp.triggerSignals.map((x) => String(x || '').trim()).filter(Boolean) : [],
      crossCuts: Array.isArray(fp.crossCuts) ? fp.crossCuts.map((x) => String(x || '').trim()).filter(Boolean) : [],
      knowledgePoints: Array.isArray(fp.knowledgePoints) ? fp.knowledgePoints.map((x) => String(x || '').trim()).filter(Boolean) : [],
      examOrigin: String(fp.examOrigin || '').trim(),
      skeleton: isDegenerateSkeleton(rawSkeleton) ? '' : rawSkeleton,
      difficulty: Number.isFinite(difficulty) ? Math.max(1, Math.min(5, Math.round(difficulty))) : 3,
    },
    skeletonMissing: isDegenerateSkeleton(rawSkeleton),
  };
}

/** 题号展示（去前导零：物理 "001" → "1"，数学 "2" → "2"） */
export function displayQuestionNum(qKey, num) {
  const n = Number(num);
  return Number.isFinite(n) ? String(n) : String(num || '').trim();
}

/** 清洗题干预览：去 Markdown 引用符 / 出处行 / 行首题号，仅取前 25 字 */
export function cleanStemPreview(text) {
  const cleaned = String(text || '')
    .split('\n')
    .map((l) => l.replace(/^\s*>\s?/, '').trim())
    .filter((l) => l && !/^出处\s*[:：]/.test(l))
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/^\s*(?:\d{1,3}\s*[.、．:：]\s*|\d{1,3}\s+)/, '')
    .trim();
  return cleaned.slice(0, 25);
}

/** 构造书本来源标签：`《书名》 · 第X页 · 第Y题`（供错题库标题格式化精确解析） */
export function buildQuestionSourceLabel(item) {
  const parts = [item?.bookName || '', `第${item?.printedPage}页`, `第${displayQuestionNum(item?.qKey, parseQuestionKey(item?.qKey || '').num)}题`];
  return parts.filter(Boolean).join(' · ');
}

/**
 * 列出物理 / 数学书在 [startPage, endPage] 内匹配到的全部具体题目。
 * 每条含：页码 + 题号 + 题干前 25 字预览 + 是否有原图 / 原始答案小标记。
 * @returns {Array<object>} 形如 { kind, page, qNum, qKey, title, source, stemPreview, hasImage, hasAnswer, item }
 */
export function listScienceQuestionsInRange(book, startPage, endPage) {
  const qMeta = book?.questionMeta;
  if (!qMeta || typeof qMeta !== 'object') return [];
  const pageByNum = buildQuestionPageMap(book);
  const pageByPrinted = new Map((book?.pages || []).map((p) => [Number(p.printedPage), p]));
  const out = [];
  for (const qKey of Object.keys(qMeta)) {
    const item = normalizeBookQuestion(qKey, qMeta[qKey], book, pageByNum, pageByPrinted);
    if (!item) continue;
    if (item.printedPage < startPage || item.printedPage > endPage) continue;
    const { num } = parseQuestionKey(qKey);
    out.push({
      kind: 'question',
      page: item.printedPage,
      qNum: displayQuestionNum(qKey, num),
      qKey: String(qKey),
      title: item.title,
      source: buildQuestionSourceLabel(item),
      stemPreview: cleanStemPreview(item.stem),
      hasImage: (item.stemImages.length + item.orphanImages.length) > 0,
      hasAnswer: Boolean(item.analysis),
      item,
    });
  }
  out.sort((a, b) => a.page - b.page || (a.qNum || '').localeCompare(b.qNum || '', undefined, { numeric: true }));
  return out;
}

/* ==================== 语文（文言文 / 现代文）：篇目 + 可选题目 ==================== */

/** 提取某页内指定题号的首行题干预览（前 25 字） */
export function extractQuestionPreview(bodyText, num) {
  const lines = String(bodyText || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i].trim();
    const m = s.match(new RegExp(`^${num}\\s*[.、．:：]\\s*`));
    if (m) {
      return cleanStemPreview(s.slice(m[0].length));
    }
  }
  return '';
}

/**
 * 列出语文书在 [startPage, endPage] 内的具体篇目（选段）与可选题目。
 * - 选段入口：页标题有意义（非「第 N 页」）或无题号的纯阅读页；
 * - 可选题目：该页检测到的每个题号各一条。
 */
export function listChineseEntriesInRange(book, startPage, endPage) {
  const pages = (book?.pages || []).filter((p) => {
    const pp = Number(p?.printedPage);
    return Number.isFinite(pp) && pp >= startPage && pp <= endPage;
  });
  const out = [];
  for (const pg of pages) {
    const pp = Number(pg.printedPage);
    const rawTitle = String(pg.title || '').trim();
    const isPlainPageLabel = /^第\s*\d+\s*页$/.test(rawTitle);
    const hasQuestions = (pg.questions || []).length > 0;
    // 无意义标题的纯题目页只列题目；其余页额外给出「选段」入口
    if (!isPlainPageLabel || !hasQuestions) {
      const segTitle = isPlainPageLabel
        ? (cleanStemPreview(pg.bodyText) || `第 ${pp} 页`)
        : rawTitle.slice(0, 24);
      out.push({
        kind: 'passage',
        page: pp,
        qNum: '',
        qKey: '',
        title: segTitle,
        source: `${book?.bookName || ''} · 第${pp}页`,
        stemPreview: cleanStemPreview(pg.bodyText),
        hasImage: /!\[[^\]]*\]\([^)]+\)/.test(String(pg.bodyText || '')),
        hasAnswer: false,
        item: null,
      });
    }
    for (const qn of pg.questions || []) {
      const num = String(qn).trim();
      if (!num) continue;
      out.push({
        kind: 'question',
        page: pp,
        qNum: num,
        qKey: String(num),
        title: `第 ${num} 题`,
        source: `${book?.bookName || ''} · 第${pp}页 · 第${num}题`,
        stemPreview: extractQuestionPreview(pg.bodyText, num),
        hasImage: false,
        hasAnswer: false,
        item: null,
      });
    }
  }
  return out;
}

/**
 * 统一入口：按书目自动分流，列出 [startPage, endPage] 内的具体可选题目 / 篇目。
 */
export function listEntriesInRange(book, startPage, endPage) {
  const subject = classifyBookSubject(book);
  if (subject === 'chinese') return listChineseEntriesInRange(book, startPage, endPage);
  return listScienceQuestionsInRange(book, startPage, endPage);
}

/** 供测试与 UI 复用的「仅题目」过滤（不含语文选段入口） */
export function listQuestionsInRange(book, startPage, endPage) {
  return listEntriesInRange(book, startPage, endPage).filter((e) => e.kind === 'question');
}

/* ==================== 默认页码区间（选书后立即列出题目 / 选段，无需手填页码） ==================== */

/**
 * 计算一本书的「首段有效页码范围」：选定书目后即使页码框为空，也能直接列出题目 / 选段。
 *
 * 规则：
 * - 起点 = 该书**首条**可选项目的页码（避免落到无题目的空白页，如数学书印页码从 4 起）；
 * - 终点 = 起点 + 4（即默认「前 5 页」）；
 * - 若前 5 页条目不足 `targetEntries` 条，则按页向后推进，直到满足条数或达到 `maxPages` 页上限；
 * - 全书无任何条目时回退到 [min, min+4]，并标记 `empty: true`。
 *
 * @param {object} book
 * @param {{targetEntries?: number, maxPages?: number}} [opts]
 * @returns {{start: number, end: number, count: number, empty?: boolean}}
 */
export function resolveDefaultPageRange(book, opts = {}) {
  const target = Number(opts?.targetEntries) > 0 ? Number(opts.targetEntries) : 8;
  const maxPages = Number(opts?.maxPages) > 0 ? Number(opts.maxPages) : 10;
  const { min, max } = getBookPageBounds(book);

  const all = listEntriesInRange(book, min, max);
  if (!all.length) {
    return { start: min, end: Math.min(max, min + 4), count: 0, empty: true };
  }

  const firstPage = Math.min(...all.map((e) => e.page));
  const pageCap = Math.min(max, firstPage + Math.max(1, maxPages) - 1);
  let end = Math.min(max, firstPage + 4);

  const countUpTo = (p) => all.reduce((n, e) => (e.page >= firstPage && e.page <= p ? n + 1 : n), 0);
  let count = countUpTo(end);

  if (count < target) {
    // 前 5 页条目偏少时按页向后扩，遇到新的更大页码就推进终点
    for (const e of all) {
      if (e.page <= end) continue;
      if (e.page > pageCap) break;
      end = e.page;
      if (countUpTo(end) >= target) break;
    }
    count = countUpTo(end);
  }

  return { start: firstPage, end: Math.min(end, max), count };
}
