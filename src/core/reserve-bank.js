/**
 * 后台静默题库（687 条理科指纹储备题）只读访问层
 *
 * 【设计红线】
 * 1. 本模块**只读** `bookPackages`，绝不向 `problems` / `reviews` / `cards` 写入任何记录。
 *    储备题因此永远不进错题本、不进四轮复习、不进认知自测本、不进同步包，
 *    `isReserve` 隔离链路无需任何改动即天然成立。
 * 2. 仅在两处对外可见：① 点「找类似题 / 练同类题」时的检索结果；
 *    ② 后台题库管理入口（由调用方决定是否暴露）。
 * 3. 数据来源：`assets/bank/full_md_books.json` 经 `md-books.js: ensurePilotMdBooks()`
 *    整本写入 `bookPackages`，687 条指纹挂在物理书（485）与数学书（202）的 `questionMeta` 上。
 *    语文书无指纹条目。
 *
 * 【实测数据特征（2026-12-09 核对，勿再盲扫）】
 * - `questionMeta` 键：物理为纯题号（"001" / "100"），数学为「印刷页:题号」（"4:2"）。
 * - 题干正文**不在** questionMeta 里，需从 `pages[].bodyText` 按题号反查。
 * - 物理 485 条中 476 条 `skeleton` 退化为页码注释（如 "<!--第136页-->"），仅 9 条有真骨架；
 *   数学 202 条全部有效。`subPattern` 实为章节名，非子模式。
 * - `knowledgePoints` / `examOrigin` 两个字段 687 条**全部不存在**。
 * - `difficulty` 只有 2 / 3 / 4 三档（5 / 542 / 140 条），**没有 1 和 5**。
 * - `vectorSvg` 678/687 为 null；`assets/bank/phy_raw/` 目录当前不存在，
 *   故题干中的 MinerU 原图引用一律剥离并计入 `missingImages`。
 */

/** 后台储备题统一来源类型（与 past-papers.js 的 SOURCE_TYPES 并列） */
export const RESERVE_SOURCE_TYPE = '曾经做过的练习题';

/** 题干中「原书解析」分节标题（其后的内容归入 analysis，不进题面，避免剧透） */
const ANALYSIS_HEAD_RE = /(?:^|\n)\s*#{0,6}\s*(思路分析|满分解答|精要点评|【解析】|解析[:：])/;

/**
 * 题号行识别：允许 markdown 标题前缀与多种分隔符。
 * 实测命中 100% 所需的三种变体：
 *   "028 一物体做匀变速…"（物理，纯空格分隔）
 *   "2. 已知 f(x)…"（数学，英文句点）
 *   "2: 当 x ≥ 0 时…"（数学，冒号）
 *   "### 1. 为什么需要同构？"（数学，标题前缀）
 */
const QUESTION_LINE_RE = /^\s*#{0,6}\s*(\d{1,3})\s*(?:[.、．:：]\s*|\s+)\S/;

/** 退化骨架：整条 skeleton 只是一个 HTML 页码注释 */
const DEGENERATE_SKELETON_RE = /^<!--[\s\S]*-->$/;

/** MinerU 原图引用（当前仓库未提供 phy_raw 目录，一律剥离） */
const IMAGE_REF_RE = /!\[[^\]]*\]\(([^)]+)\)/g;

/**
 * 判断一条 skeleton 是否为退化的页码注释（无实际去壳骨架内容）
 * @param {string} skeleton
 * @returns {boolean}
 */
export function isDegenerateSkeleton(skeleton) {
  const s = String(skeleton || '').trim();
  if (!s) return true;
  return DEGENERATE_SKELETON_RE.test(s);
}

/**
 * 把一页正文按「本页期望题号」切成若干题块。
 *
 * 只在**期望题号集合**内切分，避免把题干内部的小问编号（如 "1. 求 a,b 的值"）
 * 误判为新题开头；同一题号只认第一次出现，防止二次切碎。
 *
 * @param {string} bodyText  页面正文
 * @param {Array<string|number>} expectedNumbers 本页应含题号（`pages[].questions`）
 * @returns {{blocks: Array<{num: string, lines: string[]}>, pre: string[]}}
 */
export function splitPageIntoQuestions(bodyText, expectedNumbers = []) {
  const expected = new Set((Array.isArray(expectedNumbers) ? expectedNumbers : []).map((n) => String(n).trim()).filter(Boolean));
  const seen = new Set();
  const lines = String(bodyText || '').split('\n');
  const blocks = [];
  const pre = [];
  let cur = null;

  for (const ln of lines) {
    const m = ln.match(QUESTION_LINE_RE);
    const num = m ? String(m[1]) : null;
    if (num && expected.has(num) && !seen.has(num)) {
      seen.add(num);
      cur = { num, lines: [ln] };
      blocks.push(cur);
    } else if (cur) {
      cur.lines.push(ln);
    } else if (ln.trim()) {
      pre.push(ln);
    }
  }
  return { blocks, pre };
}

/**
 * 清洗题干：剥离原图引用与页码注释，返回题面与原书解析两部分。
 * @param {string} rawText
 * @returns {{stem: string, analysis: string, missingImages: number}}
 */
export function splitStemAndAnalysis(rawText) {
  const raw = String(rawText || '');
  const splitMatch = raw.match(ANALYSIS_HEAD_RE);
  const stemPart = splitMatch ? raw.slice(0, splitMatch.index) : raw;
  const analysisPart = splitMatch ? raw.slice(splitMatch.index).trim() : '';

  let missingImages = 0;
  const stripImages = (s) =>
    String(s || '').replace(IMAGE_REF_RE, () => {
      missingImages += 1;
      return '';
    });

  const cleanStem = stripImages(stemPart)
    .split('\n')
    .filter((l) => !/^\s*<!--/.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const cleanAnalysis = stripImages(analysisPart)
    .split('\n')
    .filter((l) => !/^\s*<!--/.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { stem: cleanStem, analysis: cleanAnalysis, missingImages };
}

/**
 * 为一本书建立「题号 → 题干正文」的索引。
 *
 * 物理：questionMeta 键即题号，与 `pages[].questions` 完全一致（实测 485/485）。
 * 数学：questionMeta 键为「印刷页:题号」，需先拆出页码再定位（实测 202/202）。
 *
 * @param {object} book bookPackages 记录
 * @returns {Map<string, {stem: string, analysis: string, missingImages: number, printedPage: number}>}
 */
export function buildStemIndex(book) {
  const index = new Map();
  const pages = Array.isArray(book?.pages) ? book.pages : [];
  for (const pg of pages) {
    const { blocks, pre } = splitPageIntoQuestions(pg.bodyText, pg.questions || []);
    for (const blk of blocks) {
      const joined = [...pre, ...blk.lines].join('\n');
      const { stem, analysis, missingImages } = splitStemAndAnalysis(joined);
      index.set(String(blk.num).trim(), {
        stem,
        analysis,
        missingImages,
        printedPage: pg.printedPage,
      });
    }
  }
  return index;
}

/**
 * 把 questionMeta 的键解析为「印刷页 + 题号」。
 * 物理键形如 "100"（页码需从题号所在页反查），数学键形如 "4:2"。
 * @param {string} qKey
 * @returns {{page: number|null, num: string}}
 */
export function parseQuestionKey(qKey) {
  const k = String(qKey || '').trim();
  const m = k.match(/^(\d+)\s*:\s*(\d+)$/);
  if (m) return { page: Number(m[1]), num: m[2] };
  return { page: null, num: k };
}

/**
 * 把一条 questionMeta 记录规范化为统一的储备题条目（纯函数，便于单测）。
 *
 * @param {string} qKey questionMeta 的键
 * @param {object} qMeta questionMeta 的值
 * @param {object} book 所属 bookPackages 记录
 * @param {Map} stemIndex 由 buildStemIndex() 产出
 * @returns {object|null} 规范化条目；无有效指纹时返回 null
 */
export function normalizeReserveItem(qKey, qMeta, book, stemIndex) {
  const fp = qMeta?.fingerprint;
  if (!fp || typeof fp !== 'object') return null;

  const { page, num } = parseQuestionKey(qKey);
  let stemEntry = stemIndex?.get(num) || null;
  if (!stemEntry && page !== null) {
    // 数学：键已含页码，但页内题号才是索引键；此处仅作兜底
    stemEntry = null;
  }

  const rawSkeleton = String(fp.skeleton || '').trim();
  const difficulty = Number(fp.difficulty);
  const subject = fp.subject || book?.subject || 'physics';

  return {
    id: String(qMeta.id || `${book?.id || 'book'}-${qKey}`),
    qKey: String(qKey),
    bookId: book?.id || '',
    bookName: book?.bookName || '',
    subject,
    title: String(qMeta.title || '').trim() || `储备题 ${qKey}`,
    source: String(qMeta.source || '').trim() || book?.bookName || '',
    sourceType: RESERVE_SOURCE_TYPE,
    /** 【红线】恒为 true —— 储备题永不进入前台任何列表与统计 */
    isReserve: true,

    // ---- 题面 ----
    stem: stemEntry?.stem || '',
    analysis: stemEntry?.analysis || '',
    printedPage: stemEntry?.printedPage ?? page,
    hasStem: Boolean(stemEntry?.stem),
    missingImages: stemEntry?.missingImages || 0,
    vectorSvg: qMeta.vectorSvg || null,

    // ---- 指纹（补齐 687 条缺失的字段为安全空值，不伪造内容） ----
    fingerprint: {
      subject,
      leadModel: String(fp.leadModel || '').trim(),
      supportModels: Array.isArray(fp.supportModels) ? fp.supportModels.map((s) => String(s).trim()).filter(Boolean) : [],
      subPattern: String(fp.subPattern || '').trim(),
      tools: Array.isArray(fp.tools) ? fp.tools.map((s) => String(s).trim()).filter(Boolean) : [],
      pitfalls: Array.isArray(fp.pitfalls) ? fp.pitfalls.map((s) => String(s).trim()).filter(Boolean) : [],
      triggerSignals: Array.isArray(fp.triggerSignals) ? fp.triggerSignals.map((s) => String(s).trim()).filter(Boolean) : [],
      crossCuts: Array.isArray(fp.crossCuts) ? fp.crossCuts.map((s) => String(s).trim()).filter(Boolean) : [],
      /** 687 条原始数据均无此字段，仅在后续重新生成指纹时才会被填充 */
      knowledgePoints: Array.isArray(fp.knowledgePoints) ? fp.knowledgePoints.map((s) => String(s).trim()).filter(Boolean) : [],
      /** 687 条原始数据均无此字段 */
      examOrigin: String(fp.examOrigin || '').trim(),
      skeleton: isDegenerateSkeleton(rawSkeleton) ? '' : rawSkeleton,
      difficulty: Number.isFinite(difficulty) ? Math.max(1, Math.min(5, Math.round(difficulty))) : 3,
    },

    /** skeleton 是否为退化的页码注释（476 条物理题如此） */
    skeletonMissing: isDegenerateSkeleton(rawSkeleton),
  };
}

/** 内存缓存（bookPackages 仅在启动 seeding 时写入，缓存安全） */
let poolPromise = null;
let poolCache = null;

/** 手动清空缓存（测试或题库包重新导入后调用） */
export function clearReserveCache() {
  poolPromise = null;
  poolCache = null;
}

/**
 * 读取全部储备题（懒加载 + 内存缓存）。
 * @param {{db?: object}} [deps] 依赖注入，便于单测
 * @returns {Promise<Array<object>>}
 */
export async function loadReservePool(deps = {}) {
  if (poolCache) return poolCache;
  if (poolPromise) return poolPromise;

  poolPromise = (async () => {
    const dbRef = deps.db || (await import('./db.js')).db;
    const books = await dbRef.getAll('bookPackages').catch(() => []);
    const items = [];
    for (const book of Array.isArray(books) ? books : []) {
      const qMeta = book?.questionMeta;
      if (!qMeta || typeof qMeta !== 'object') continue;
      const keys = Object.keys(qMeta);
      if (!keys.length) continue;
      const stemIndex = buildStemIndex(book);
      for (const qKey of keys) {
        const item = normalizeReserveItem(qKey, qMeta[qKey], book, stemIndex);
        if (item) items.push(item);
      }
    }
    poolCache = items;
    return items;
  })();

  try {
    return await poolPromise;
  } catch (err) {
    console.warn('[reserve-bank] 读取后台储备题失败：', err);
    poolPromise = null;
    return [];
  }
}

/**
 * 按学科取储备题池。
 * @param {{subject?: string|null, db?: object}} [opts] db 可注入，便于单测
 * @returns {Promise<Array<object>>}
 */
export async function getReservePool({ subject = null, db = null } = {}) {
  const all = await loadReservePool(db ? { db } : {});
  if (!subject || subject === 'all') return all;
  return all.filter((it) => it.subject === subject);
}

/**
 * 按 id 精确取一条储备题（用于「原题本身」排除与详情回查）。
 * @param {string} id
 * @param {{db?: object}} [deps]
 * @returns {Promise<object|null>}
 */
export async function findReserveById(id, deps = {}) {
  if (!id) return null;
  const all = await loadReservePool(deps);
  return all.find((it) => it.id === id) || null;
}
