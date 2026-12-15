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
 * - `vectorSvg` 678/687 为 null。
 * - MinerU 原图：物理 381 题共 600 张，已由 `scripts/bind_mineru_images.py`
 *   压缩为 webp 存入 `assets/bank/images/`，并回写为 `questionMeta[key].images`
 *   （字段：`src` / `w` / `h` / `printedPage` / `bbox`）。
 *   题干里的 `![](...)` markdown 引用仍一律剥离（它们指向已不存在的 `phy_raw/`），
 *   改由 `images` 数组驱动前端渲染；**未被 images 覆盖的引用才计入 `missingImages`**。
 */

/** 后台储备题统一来源类型（与 past-papers.js 的 SOURCE_TYPES 并列） */
export const RESERVE_SOURCE_TYPE = '曾经做过的练习题';

/** 学科归一化（中文「数学」/ 书名后缀 `math_daoshu` → 标准键 `math`） */
import { normalizeSubjectKey } from './schema.js';
import { BANK_OVERLAY_FIELDS, getSubjectDictionary } from './taxonomy-dictionary.js';

/**
 * 静态题库包兜底地址（相对站点根）。
 * 【红线】仅内存只读解析，**绝不**回写 `bookPackages` —— 用户未导入就是未导入，
 * 这里只是保证「任何设备打开就能直接读到 687 道储备题」。
 */
export const RESERVE_STATIC_URLS = Object.freeze([
  './assets/bank/full_md_books.json',
  'assets/bank/full_md_books.json',
]);

/**
 * 外置只读分类校准覆盖层地址（Task 1B 挂载）。
 * 【红线】仅内存只读叠加，绝不修改 full_md_books.json，也绝不写回 bookPackages。
 */
export const TAXONOMY_OVERLAY_URLS = Object.freeze([
  './assets/bank/bank_taxonomy_overlay.json',
  'assets/bank/bank_taxonomy_overlay.json',
]);

const OVERLAY_META_KEYS = new Set([
  '_meta',
  'schemaVersion',
  'dictionaryVersion',
  'readOnly',
  'note',
  'keyFormat',
  'overlayFields',
  'entries',
]);

/**
 * 从覆盖层 JSON 对象中提取条目映射（同时兼容 `{ entries: {...} }` 与平铺 `{ [id]: {...}, _meta }` 两种形态）。
 * @param {unknown} raw
 * @returns {Record<string, object>}
 */
function unwrapTaxonomyOverlayMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  if (raw.entries && typeof raw.entries === 'object' && !Array.isArray(raw.entries)) {
    return raw.entries;
  }
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (OVERLAY_META_KEYS.has(k)) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = v;
  }
  return out;
}

/**
 * 拉取外置只读分类校准覆盖层（只读，文件不存在、失败或离线时静默返回空映射不报错）。
 * @returns {Promise<Record<string, object>>}
 */
export async function fetchTaxonomyOverlay() {
  if (typeof fetch !== 'function') return {};
  for (const url of TAXONOMY_OVERLAY_URLS) {
    try {
      const resp = await fetch(url, { cache: 'no-store' });
      if (!resp.ok) continue;
      const data = await resp.json();
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        return unwrapTaxonomyOverlayMap(data);
      }
    } catch { /* 文件不存在或离线时静默跳过 */ }
  }
  return {};
}

/**
 * 根据封闭标准词典，为题目反推其所属「表面伪装大专题（topicDomain）」。
 * 仅作内存兜底，优先使用外置覆盖层显式指定的 topicDomain。
 */
export function inferTopicDomainFromDictionary(subject, leadModel = '', subPattern = '') {
  const dict = getSubjectDictionary(subject);
  if (!dict || !Array.isArray(dict.topics)) return '';
  const lm = String(leadModel || '').trim();
  const sp = String(subPattern || '').trim();
  if (lm) {
    for (const topic of dict.topics) {
      if (topic.leadModels.includes(lm)) return topic.name;
    }
    for (const topic of dict.topics) {
      if (topic.leadModels.some((m) => m.includes(lm) || lm.includes(m))) return topic.name;
    }
  }
  if (sp) {
    for (const topic of dict.topics) {
      if (sp.includes(topic.name) || topic.name.includes(sp)) return topic.name;
      if (topic.leadModels.some((m) => sp.includes(m))) return topic.name;
    }
  }
  return '';
}

/**
 * 拉取静态题库包（只读，不写库）。
 * Node / 测试环境下 fetch 相对路径会抛错，这里一律吞掉并返回空数组。
 * @returns {Promise<Array<object>>}
 */
export async function fetchStaticBookPackages() {
  if (typeof fetch !== 'function') return [];
  for (const url of RESERVE_STATIC_URLS) {
    try {
      const resp = await fetch(url, { cache: 'no-store' });
      if (!resp.ok) continue;
      const data = await resp.json();
      if (Array.isArray(data)) return data.filter((b) => b && typeof b === 'object');
    } catch { /* 换下一个地址 */ }
  }
  return [];
}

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
 *
 * 注意：`missingImages` 这里统计的是**正文里出现的原图引用条数**（不管是否已绑定）。
 * 是否真正缺失由 `normalizeReserveItem()` 结合 `qMeta.images` 二次判定。
 *
 * @param {string} rawText
 * @returns {{stem: string, analysis: string, missingImages: number, imageRefs: string[], stemRefs: string[], analysisRefs: string[]}}
 */
export function splitStemAndAnalysis(rawText) {
  const raw = String(rawText || '');
  const splitMatch = raw.match(ANALYSIS_HEAD_RE);
  const stemPart = splitMatch ? raw.slice(0, splitMatch.index) : raw;
  const analysisPart = splitMatch ? raw.slice(splitMatch.index).trim() : '';

  let missingImages = 0;
  /** 正文里引用的原图文件名（去重，用于与 qMeta.images 对账） */
  const imageRefs = [];
  const makeStripper = (bucket) => (s) =>
    String(s || '').replace(IMAGE_REF_RE, (_m, url) => {
      missingImages += 1;
      const base = String(url || '')
        .trim()
        .split(/[\\/]/)
        .pop();
      if (base) {
        if (!imageRefs.includes(base)) imageRefs.push(base);
        if (!bucket.includes(base)) bucket.push(base);
      }
      return '';
    });

  const stemRefs = [];
  const analysisRefs = [];
  const stripStem = makeStripper(stemRefs);
  const stripAnalysis = makeStripper(analysisRefs);

  const cleanStem = stripStem(stemPart)
    .split('\n')
    .filter((l) => !/^\s*<!--/.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const cleanAnalysis = stripAnalysis(analysisPart)
    .split('\n')
    .filter((l) => !/^\s*<!--/.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { stem: cleanStem, analysis: cleanAnalysis, missingImages, imageRefs, stemRefs, analysisRefs };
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
      const { stem, analysis, missingImages, imageRefs, stemRefs, analysisRefs } = splitStemAndAnalysis(joined);
      const entry = {
        stem,
        analysis,
        missingImages,
        imageRefs,
        stemRefs,
        analysisRefs,
        printedPage: pg.printedPage,
      };
      const numKey = String(blk.num).trim();
      if (pg.printedPage !== null && pg.printedPage !== undefined) {
        index.set(`${pg.printedPage}:${numKey}`, entry);
      }
      index.set(numKey, entry);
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
 * 规范化 `qMeta.images`（由 scripts/bind_mineru_images.py 回写）。
 *
 * 契约字段：`src`（站点相对路径，如 `assets/bank/images/xxx.webp`）、
 * `w` / `h`（压缩后像素）、可选 `printedPage` / `bbox`。
 * 非法条目一律丢弃，绝不抛错。
 *
 * @param {unknown} raw
 * @returns {Array<{src: string, w: number, h: number, printedPage?: number, bbox?: number[]}>}
 */
export function normalizeReserveImages(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const im of raw) {
    const src = String(im?.src || '').trim();
    if (!src || seen.has(src)) continue;
    // 只接受站内相对路径，杜绝 javascript: / http: 注入
    if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) continue;
    seen.add(src);
    const item = {
      src,
      w: Number.isFinite(Number(im.w)) ? Number(im.w) : 0,
      h: Number.isFinite(Number(im.h)) ? Number(im.h) : 0,
    };
    if (Number.isFinite(Number(im.printedPage))) item.printedPage = Number(im.printedPage);
    if (Array.isArray(im.bbox) && im.bbox.length === 4 && im.bbox.every((n) => Number.isFinite(Number(n)))) {
      item.bbox = im.bbox.map(Number);
    }
    out.push(item);
  }
  return out;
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
  const stemEntry =
    (page !== null ? stemIndex?.get(`${page}:${num}`) : null) ||
    stemIndex?.get(num) ||
    null;

  const rawSkeleton = String(fp.skeleton || '').trim();
  const difficulty = Number(fp.difficulty);
  const subject = normalizeSubjectKey(fp.subject || book?.subject) || 'physics';

  // ---- 原图：优先用 scripts/bind_mineru_images.py 回写的 qMeta.images ----
  const images = normalizeReserveImages(qMeta.images);
  // 正文引用里未被 images 覆盖的部分才算真正缺失（诚实计数，不谎报）
  const refs = stemEntry?.imageRefs || [];
  const boundStems = new Set(images.map((im) => String(im.src).split(/[\\/]/).pop().replace(/\.[^.]+$/, '')));
  const missingImages = refs.filter((r) => !boundStems.has(String(r).replace(/\.[^.]+$/, ''))).length;

  /** 按「题干 / 解析」归属分组，未在正文出现的图归入题干（避免解析剧透） */
  const byName = new Map(images.map((im) => [String(im.src).split(/[\\/]/).pop().replace(/\.[^.]+$/, ''), im]));
  const claimed = new Set();
  const pick = (list) => {
    const out = [];
    for (const n of list) {
      const key = String(n).replace(/\.[^.]+$/, '');
      if (claimed.has(key)) continue;   // 一张图只归一处，题干优先
      const im = byName.get(key);
      if (!im) continue;
      claimed.add(key);
      out.push(im);
    }
    return out;
  };
  const stemImages = pick(stemEntry?.stemRefs || []);
  const analysisImages = pick(stemEntry?.analysisRefs || []);
  const orphanImages = images.filter((im) => !claimed.has(String(im.src).split(/[\\/]/).pop().replace(/\.[^.]+$/, '')));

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
    /** 已绑定并压缩入库的原图（webp），供 similar-card.js 渲染 */
    images,
    /** 属于题干的原图（题面下方渲染） */
    stemImages,
    /** 属于原书解析的原图（折叠面板内渲染，避免剧透） */
    analysisImages,
    /** 已绑定但正文未引用的原图（仍展示在题干区，不丢图） */
    orphanImages,
    /** 正文引用了但尚未绑定的原图数（已绑定的不计入） */
    missingImages,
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
 * 把若干本书的 questionMeta 展开为规范化条目。
 * @param {Array<object>} books
 * @returns {Array<object>}
 */
function expandBooks(books) {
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
  return items;
}

/**
 * 老设备缓存覆盖时需要从静态包同步的字段。
 *
 * 【为什么需要】`missingImages` 归零是靠 `scripts/bind_mineru_images.py` 把
 * `questionMeta[key].images` 回写进 `full_md_books.json` 实现的；而老设备 IndexedDB 里
 * 存的是**绑图之前**的旧书目，`loadReservePool()` 只要在库里读到带指纹的书就整本采用，
 * 静态包被完全跳过 —— 于是题卡永远显示「原题含 N 张 MinerU 原图，尚未绑定到本地」。
 * 这里按「书目 id + 题号」把静态包的最新图片字段与正文覆盖到内存候选池，
 * **只改内存，绝不写回 `bookPackages`**，用户无需手动清缓存。
 */
export const STATIC_OVERLAY_FIELDS = Object.freeze([
  'images',
  'stemImages',
  'analysisImages',
  'orphanImages',
  'missingImages',
  /** 正文图片路径已改写，题干 / 解析文本也要一并同步 */
  'stem',
  'analysis',
  'hasStem',
  'printedPage',
]);

/** 候选池条目的稳定键：书目 id + 题号 */
function overlayKey(item) {
  return `${item?.bookId || ''}::${item?.qKey || ''}`;
}

/**
 * 用静态包条目覆盖库内条目的图片与正文相关字段（原地修改传入的内存条目）。
 * @param {Array<object>} items 库内展开的条目
 * @param {Array<object>} staticItems 静态包展开的条目
 * @returns {Array<object>} 同一批 items（已就地覆盖）
 */
export function applyStaticOverlay(items, staticItems) {
  const byKey = new Map();
  for (const s of Array.isArray(staticItems) ? staticItems : []) {
    byKey.set(overlayKey(s), s);
  }
  if (!byKey.size) return items;
  for (const it of Array.isArray(items) ? items : []) {
    const s = byKey.get(overlayKey(it));
    if (!s) continue;
    for (const f of STATIC_OVERLAY_FIELDS) {
      const v = s[f];
      it[f] = Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? { ...x } : x)) : v;
    }
  }
  return items;
}

const OVERLAY_ARRAY_FIELDS = new Set([
  'supportModels',
  'tools',
  'knowledgePoints',
  'pitfalls',
  'triggerSignals',
]);

const OVERLAY_STRING_FIELDS = new Set([
  'leadModel',
  'examOrigin',
]);

function normalizeOverlayArrayValue(val) {
  if (Array.isArray(val)) {
    return [...new Set(val.map((x) => String(x ?? '').trim()).filter(Boolean))];
  }
  if (typeof val === 'string') {
    const s = val.trim();
    return s ? [s] : [];
  }
  return [];
}

function normalizeOverlayStringValue(val) {
  if (typeof val === 'string') return val.trim();
  if (Array.isArray(val)) {
    return val.map((x) => String(x ?? '').trim()).filter(Boolean).join(' / ');
  }
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return '';
}

/**
 * 将外置只读校准层 `bank_taxonomy_overlay.json` 内存叠加到储备题池（绝不写回原库与 IndexedDB）。
 * 只允许叠加 `BANK_OVERLAY_FIELDS` 白名单字段（含 pitfalls / triggerSignals / examOrigin）；
 * 对数组/字符串做好类型归一化与空值兜底，不覆盖原库已有非空值除非覆盖层有明确新值；
 * 100% 向后兼容旧 7 字段覆盖层文件；若某题未指定 `topicDomain`，
 * 顺手用封闭标准词典补齐内存态 `topicDomain`（便于同专题异法混排）。
 *
 * @param {Array<object>} items 内存储备题列表
 * @param {Record<string, object>} overlayEntries 形如 { "id" | "bookId::qKey": { topicDomain, leadModel, ... } }
 * @returns {Array<object>} 同一批 items（已就地叠加副本）
 */
export function applyTaxonomyOverlay(items, overlayEntries = {}) {
  const map = unwrapTaxonomyOverlayMap(overlayEntries);
  const list = Array.isArray(items) ? items : [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    if (!it.fingerprint || typeof it.fingerprint !== 'object') it.fingerprint = {};
    // 安全空值兜底：确保新增三字段及基础数组字段在内存态永不为 undefined/非法类型
    if (!Array.isArray(it.fingerprint.pitfalls)) it.fingerprint.pitfalls = [];
    if (!Array.isArray(it.fingerprint.triggerSignals)) it.fingerprint.triggerSignals = [];
    if (typeof it.fingerprint.examOrigin !== 'string') it.fingerprint.examOrigin = '';

    const patch = map[overlayKey(it)] || map[it.id] || null;
    if (patch && typeof patch === 'object') {
      for (const field of BANK_OVERLAY_FIELDS) {
        if (!Object.prototype.hasOwnProperty.call(patch, field)) continue;
        const val = patch[field];
        if (val === null || val === undefined) continue;
        if (field === 'topicDomain') {
          const td = normalizeOverlayStringValue(val);
          if (td) {
            it.topicDomain = td;
            it.fingerprint.topicDomain = td;
          }
        } else if (field === 'difficulty') {
          if (val !== '' && typeof val !== 'boolean') {
            const n = Number(val);
            if (Number.isFinite(n)) {
              it.fingerprint.difficulty = Math.max(1, Math.min(5, Math.round(n)));
            }
          }
        } else if (field === 'skeleton') {
          const sk = normalizeOverlayStringValue(val);
          if (sk && !isDegenerateSkeleton(sk)) {
            it.fingerprint.skeleton = sk;
            it.skeletonMissing = false;
          }
        } else if (OVERLAY_ARRAY_FIELDS.has(field)) {
          const clean = normalizeOverlayArrayValue(val);
          // 仅当覆盖层提供了明确非空新值时才覆盖，绝不以空数组抹掉原库已有非空值
          if (clean.length > 0) {
            it.fingerprint[field] = clean;
          } else if (!Array.isArray(it.fingerprint[field])) {
            it.fingerprint[field] = [];
          }
        } else if (OVERLAY_STRING_FIELDS.has(field)) {
          const s = normalizeOverlayStringValue(val);
          if (s) {
            it.fingerprint[field] = s;
          } else if (typeof it.fingerprint[field] !== 'string') {
            it.fingerprint[field] = '';
          }
        }
      }
    }
    if (!it.topicDomain) {
      const derived = inferTopicDomainFromDictionary(it.subject, it.fingerprint.leadModel, it.fingerprint.subPattern);
      if (derived) {
        it.topicDomain = derived;
        it.fingerprint.topicDomain = derived;
      }
    }
  }
  return list;
}

/**
 * 读取全部储备题（懒加载 + 内存缓存）。
 *
 * 【自动载入兜底（2026-12-09 修复）】
 * 全新设备 / 清过 IndexedDB 的设备上 `bookPackages` 是空的——过去 `ensurePilotMdBooks()`
 * 只在用户打开「精读 → 拍照排雷」页时才会触发，没走过那一页就永远读不到 687 道储备题，
 * 五阶闯关于是全阶「暂缺」。现在**始终只读**拉取 `assets/bank/full_md_books.json`：
 *   - 库里没有的书 → 直接补进内存候选池；
 *   - 库里已有的书 → 按题号覆盖图片字段与正文（见 `applyStaticOverlay`），老缓存不再遮盖新图。
 * 全程绝不写库。
 *
 * @param {{db?: object, fetchStatic?: boolean}} [deps] 依赖注入，便于单测
 * @returns {Promise<Array<object>>}
 */
export async function loadReservePool(deps = {}) {
  if (poolCache) return poolCache;
  if (poolPromise) return poolPromise;

  poolPromise = (async () => {
    const dbRef = deps.db || (await import('./db.js')).db;
    const dbBooks = await dbRef.getAll('bookPackages').catch(() => []);
    const usable = (Array.isArray(dbBooks) ? dbBooks : []).filter(
      (b) => b?.questionMeta && Object.keys(b.questionMeta).length
    );

    let items = expandBooks(usable);

    // 静态兜底 + 老缓存覆盖：始终只读拉取，绝不回写 bookPackages
    if (deps.fetchStatic !== false && typeof fetch === 'function') {
      const staticBooks = await fetchStaticBookPackages();
      if (staticBooks.length) {
        const staticItems = expandBooks(staticBooks);
        applyStaticOverlay(items, staticItems);
        const have = new Set(items.map(overlayKey));
        const extra = staticItems.filter((s) => !have.has(overlayKey(s)));
        if (extra.length) items = items.concat(extra);
      }
    }

    // 外置只读分类校准层（bank_taxonomy_overlay.json）：仅内存叠加，绝不写回原库与 IndexedDB
    const taxonomyOverlay = deps.taxonomyOverlay !== undefined
      ? deps.taxonomyOverlay
      : (deps.fetchStatic !== false && typeof fetch === 'function' ? await fetchTaxonomyOverlay() : {});
    applyTaxonomyOverlay(items, taxonomyOverlay);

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
 * 按学科取储备题池（学科标识先归一化，中英文写法都能命中）。
 * @param {{subject?: string|null, db?: object, fetchStatic?: boolean}} [opts] db 可注入，便于单测
 * @returns {Promise<Array<object>>}
 */
export async function getReservePool({ subject = null, db = null, fetchStatic = undefined } = {}) {
  const all = await loadReservePool(db ? { db, fetchStatic } : { fetchStatic });
  const key = normalizeSubjectKey(subject);
  if (!key) return all;
  return all.filter((it) => it.subject === key);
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
