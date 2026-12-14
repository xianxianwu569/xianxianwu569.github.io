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
import { splitClassicalMaterials } from './classical.js';
export { splitClassicalMaterials };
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

/* ==================== 语文（文言文 / 现代文）：跨页语义篇目切分 + 零串题 + Markdown 清洗 ==================== */

const CN_CHAPTER_HEAD_RE = /^\s*#{1,4}\s*(?:阅读\s*[ⅠⅡⅢⅣ1-4]|第[一二三四五六七八九十\d]+章|(?:基础|进阶|挑战)题组)\b/;
const CN_PASSAGE_START_RE = /^\s*#{0,6}\s*(?:(?:基础|进阶|挑战)?题组\s*[一二三四五六七八九十\d]+\b|阅读下面的(?:文字|文言文|材料|古代诗歌|小说|散文)[，,、\s])/;
const CN_EXAM_INSTRUCTION_RE = /^\s*#{0,6}\s*(?:(?:基础|进阶|挑战)?题组\s*[一二三四五六七八九十\d]+(?:\s+阅读下面的.*)?|阅读下面的(?:文字|文言文|材料|古代诗歌|小说|散文)[，,].*完成\s*\d+\s*(?:\\?[~～\-—至]\s*\d+)?\s*题[。.]?(?:\s*[（(][^）)]*[）)])?)\s*$/;
const CN_SUBSECTION_RE = /^(?:第[一二三四五六七八九十百\d]+[节回章部分]|材料[一二三四五1-5][：:]?|[甲乙丙丁])$/;
const CN_QUESTION_START_RE = /^\s*(?:#{1,6}\s*)?(\d{1,2})\s*[.、．:：]\s*(.+)$/;
const CN_QUESTION_SIGNAL_RE = /(?:下列|请结合|请简要|请概括|请分析|根据材料|根据原文|结合文本|结合材料|把.*翻译|文中画|（\s*\d+\s*分\s*）|\(\s*\d+\s*分\s*\)|正确的一项|不正确的一项|恰当的一项|不恰当的一项|有怎样的作用|谈谈你的看法|有何不同|有哪些|如何塑造|简要说明|简要分析|补写|断句|句读|分析鉴赏|理解与分析|理解和分析|概述)/;
const CN_OPTION_LINE_RE = /^\s*[A-D]\s*[.、．:：]\s*\S/;
const CN_SUBQ_LINE_RE = /^\s*[（(]\s*\d+\s*[)）]/;

/**
 * 彻底清洗语文正文与标题中的原始 Markdown / MinerU 噪音：
 * - 清除 `<!-- 第X页 -->` 注释与残留图片语法 `![...](...)`
 * - 去除行首 `### ` 标题井号
 * - 还原转义反斜杠：`6\~9` → `6~9`、`\_` → `_`、`\-` → `-`
 * - 清除 LaTeX 注释角标（如 `$^{①}$`、`$^{[注]}$`）
 */
export function cleanChineseMarkdownNoise(rawText) {
  let s = String(rawText || '').replace(/\r\n?/g, '\n');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/!\[[^\]]*\]\([^)]+\)/g, '');
  // 清除 LaTeX 上标注释符号（保留普通公式以外的语文角标清洗）
  s = s.replace(/\$\s*\^\s*\{[^}]{1,8}\}\s*\$/g, '');
  s = s.replace(/\^\s*\{[①②③④⑤⑥⑦⑧⑨⑩注\[\]\d]+\}/g, '');
  // 还原 Markdown 反斜杠转义噪音（如 6\~9题、\_）
  s = s.replace(/\\([~_*#\-+[\]()])/g, '$1');

  const lines = s.split('\n').map((ln) => {
    let t = ln.replace(/^\s*#{1,6}\s+/, '').trim();
    t = t.replace(/^\s*>\s?/, '').trim();
    return t;
  });

  // 合并连续空行为单空行，去掉首尾空白
  const out = [];
  let prevBlank = true;
  for (const ln of lines) {
    if (!ln) {
      if (!prevBlank) {
        out.push('');
        prevBlank = true;
      }
    } else {
      out.push(ln);
      prevBlank = false;
    }
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n').trim();
}

function isLikelyChineseQuestionLine(rawLine, nextNonEmptyLines = []) {
  const s = String(rawLine || '').trim();
  if (!s || CN_SUBQ_LINE_RE.test(s) || CN_OPTION_LINE_RE.test(s)) return null;
  const m = s.match(CN_QUESTION_START_RE);
  if (!m) return null;
  const num = String(m[1]).trim();
  const body = String(m[2] || '').trim();
  const n = Number(num);
  if (!Number.isFinite(n) || n <= 0 || n > 30) return null;
  if (CN_QUESTION_SIGNAL_RE.test(body)) return { num, body };
  const lookAhead = nextNonEmptyLines.slice(0, 3).join('\n');
  if (CN_OPTION_LINE_RE.test(lookAhead) || CN_SUBQ_LINE_RE.test(lookAhead)) {
    return { num, body };
  }
  return null;
}

const CHINESE_SEGMENT_CACHE = new WeakMap();

/**
 * 跨页语义切分语文电子书：将每个独立篇目严格拆分为「纯净正文 pureProse」与「本篇自带习题 exercises」，
 * 彻底杜绝同页上半截上一篇尾题（如 P76 的 7/8/9 题）串入当前篇目（如《左镰（节选）》）。
 */
export function segmentChineseBookPassages(book) {
  if (!book || typeof book !== 'object') return [];
  if (CHINESE_SEGMENT_CACHE.has(book)) return CHINESE_SEGMENT_CACHE.get(book);

  const sortedPages = [...(Array.isArray(book.pages) ? book.pages : [])]
    .filter((p) => p && Number.isFinite(Number(p.printedPage)))
    .sort((a, b) => Number(a.printedPage) - Number(b.printedPage));

  // 展平全书行流，每行保留真实页码与原始格式标记
  const stream = [];
  for (const pg of sortedPages) {
    const page = Number(pg.printedPage);
    const rawLines = String(pg.bodyText || '').replace(/\r\n?/g, '\n').split('\n');
    for (const raw of rawLines) {
      const trimmed = raw.trim();
      if (!trimmed || /^<!--[\s\S]*-->$/.test(trimmed) || /^!\[[^\]]*\]\([^)]+\)$/.test(trimmed)) continue;
      stream.push({
        page,
        raw: trimmed,
        isHeading: /^\s*#{1,6}\s+/.test(trimmed),
        clean: cleanChineseMarkdownNoise(trimmed),
      });
    }
  }

  const units = [];
  let cur = null;
  let curExercise = null;
  let inExercises = false;

  const finalizeExercise = () => {
    if (cur && curExercise && curExercise.lines.length) {
      const text = cleanChineseMarkdownNoise(curExercise.lines.join('\n'));
      if (text) {
        cur.exercises.push({
          qNum: curExercise.qNum,
          page: curExercise.page,
          text,
          preview: cleanStemPreview(text),
        });
      }
    }
    curExercise = null;
  };

  const finalizeUnit = () => {
    finalizeExercise();
    if (!cur) return;
    if (!cur.proseLines.length && !cur.exercises.length) {
      cur = null;
      return;
    }
    // 提取干净篇名：优先取紧邻篇首的 ### 标题（排除「第三节 / 材料一 / 甲」等分节标）
    let pickedTitle = '';
    for (const item of cur.proseLines.slice(0, 6)) {
      if (item.isInstruction) continue;
      const t = item.clean;
      if (!t || CN_SUBSECTION_RE.test(t) || /^（?(?:摘编|节选|选)自/.test(t)) continue;
      if (item.isHeading && t.length >= 2 && t.length <= 32) {
        pickedTitle = t;
        break;
      }
    }
    const pureLines = cur.proseLines
      .filter((item) => !item.isInstruction)
      .map((item) => item.clean)
      .filter(Boolean);

    if (!pickedTitle) {
      const firstBody = pureLines.find((l) => !CN_SUBSECTION_RE.test(l) && l.length >= 2) || '';
      pickedTitle = firstBody.replace(/^(?:材料[一二三四五1-5][：:]\s*)/, '').slice(0, 22) || `第 ${cur.startPage} 页选段`;
    }

    const pureProse = pureLines.join('\n\n').trim();
    const prosePages = [...new Set(cur.proseLines.filter((x) => !x.isInstruction).map((x) => x.page))];
    const allPages = [...new Set([...prosePages, ...cur.exercises.map((x) => x.page)])].sort((a, b) => a - b);

    units.push({
      id: `cn-unit-${units.length + 1}-p${cur.startPage}`,
      title: pickedTitle,
      startPage: prosePages[0] ?? cur.startPage,
      endPage: prosePages[prosePages.length - 1] ?? cur.endPage,
      allPages,
      prosePages,
      pureProse,
      exercises: cur.exercises,
    });
    cur = null;
    inExercises = false;
  };

  const startNewUnit = (page) => {
    finalizeUnit();
    cur = {
      startPage: page,
      endPage: page,
      proseLines: [],
      exercises: [],
    };
    inExercises = false;
    curExercise = null;
  };

  for (let i = 0; i < stream.length; i++) {
    const entry = stream[i];
    const nextNonEmpty = stream.slice(i + 1, i + 4).map((x) => x.raw);

    // 1. 章节总标题（如「## 阅读Ⅰ」「## 基础题组」）结束上一篇，不并入正文
    if (CN_CHAPTER_HEAD_RE.test(entry.raw) && !CN_PASSAGE_START_RE.test(entry.raw)) {
      finalizeUnit();
      continue;
    }

    // 2. 新篇目起点（如「### 题组 2 阅读下面的文字，完成6\~9题。」）
    if (CN_PASSAGE_START_RE.test(entry.raw)) {
      const hasBodyAlready = cur && (cur.proseLines.some((l) => !l.isInstruction) || cur.exercises.length > 0);
      if (!cur || hasBodyAlready) {
        startNewUnit(entry.page);
      }
      cur.endPage = entry.page;
      cur.proseLines.push({ ...entry, isInstruction: true });
      continue;
    }

    // 3. 考题检测
    const qHit = isLikelyChineseQuestionLine(entry.raw, nextNonEmpty);
    if (qHit) {
      if (!cur) startNewUnit(entry.page);
      finalizeExercise();
      inExercises = true;
      cur.endPage = entry.page;
      curExercise = { qNum: qHit.num, page: entry.page, lines: [entry.raw] };
      continue;
    }

    // 若已在习题区，检查是否为后续编号题（如 8. / 9. 即使不含常见关键词也识别）
    if (inExercises) {
      const mNext = entry.raw.match(CN_QUESTION_START_RE);
      if (mNext && !CN_SUBQ_LINE_RE.test(entry.raw) && !CN_OPTION_LINE_RE.test(entry.raw) && Number(mNext[1]) <= 30) {
        finalizeExercise();
        cur.endPage = entry.page;
        curExercise = { qNum: String(mNext[1]).trim(), page: entry.page, lines: [entry.raw] };
        continue;
      }
      if (curExercise) {
        cur.endPage = entry.page;
        curExercise.lines.push(entry.raw);
        continue;
      }
    }

    // 4. 普通正文行
    if (!cur) startNewUnit(entry.page);
    cur.endPage = entry.page;
    const isInstruction = CN_EXAM_INSTRUCTION_RE.test(entry.raw);
    cur.proseLines.push({ ...entry, isInstruction });
  }

  finalizeUnit();
  CHINESE_SEGMENT_CACHE.set(book, units);
  return units;
}

/** 提取某页内指定题号的首行题干预览（前 25 字） */
export function extractQuestionPreview(bodyText, num) {
  const lines = String(bodyText || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const s = cleanChineseMarkdownNoise(lines[i]);
    const m = s.match(new RegExp(`^${num}\\s*[.、．:：]\\s*`));
    if (m) {
      return cleanStemPreview(s.slice(m[0].length));
    }
  }
  return '';
}

/**
 * 列出语文书在 [startPage, endPage] 内的具体篇目（选段）与可选题目：
 * - 选段入口严格按语义篇目切分（如 P76 直接列出《左镰（节选）》纯净选段，绝不混入上半截鲁迅 7/8/9 题）；
 * - 可选题目精确绑定其真实所属篇目（unitId），点选某题仅载入所属篇目正文 + 该道题；
 * - 标题与预览均已清除原始 Markdown 噪音。
 */
export function listChineseEntriesInRange(book, startPage, endPage) {
  const pages = (book?.pages || []).filter((p) => {
    const pp = Number(p?.printedPage);
    return Number.isFinite(pp) && pp >= startPage && pp <= endPage;
  });
  const units = segmentChineseBookPassages(book);
  const out = [];
  const emittedUnitIds = new Set();

  for (const pg of pages) {
    const pp = Number(pg.printedPage);
    // 1. 优先列出在本页开启的真实语义篇目（或跨越到本页但尚未列出的正文篇目）
    const startingUnits = units.filter((u) => u.pureProse && u.startPage === pp);
    const continuingUnits = !startingUnits.length
      ? units.filter((u) => u.pureProse && u.prosePages.includes(pp) && !emittedUnitIds.has(u.id))
      : [];
    const pageUnits = [...startingUnits, ...continuingUnits];

    const alreadyCoveredByEmittedUnit = units.some((u) => u.pureProse && u.prosePages.includes(pp) && emittedUnitIds.has(u.id));

    if (pageUnits.length) {
      for (const u of pageUnits) {
        if (emittedUnitIds.has(u.id)) continue;
        emittedUnitIds.add(u.id);
        const pageSpan = u.startPage === u.endPage ? `第${u.startPage}页` : `第${u.startPage}–${u.endPage}页`;
        out.push({
          kind: 'passage',
          page: u.startPage,
          endPage: u.endPage,
          pageEnd: u.endPage,
          exerciseCount: u.exercises.length,
          qNum: '',
          qKey: '',
          unitId: u.id,
          title: u.title.slice(0, 24),
          source: `${book?.bookName || ''} · ${pageSpan}`,
          stemPreview: cleanStemPreview(u.pureProse),
          hasImage: /!\[[^\]]*\]\([^)]+\)/.test(String(pg.bodyText || '')),
          hasAnswer: false,
          item: null,
        });
      }
    } else if (!alreadyCoveredByEmittedUnit) {
      // 兼容扉页/章首页（如 P1「阅读Ⅰ」）且无题号时给出轻量目录页条目，保证默认页码区间不丢页
      const rawTitle = cleanChineseMarkdownNoise(pg.title || '');
      const isPlainPageLabel = /^第\s*\d+\s*页$/.test(rawTitle);
      const hasQuestions = (pg.questions || []).length > 0;
      if (!isPlainPageLabel && !hasQuestions) {
        out.push({
          kind: 'passage',
          page: pp,
          endPage: pp,
          qNum: '',
          qKey: '',
          unitId: '',
          title: rawTitle.slice(0, 24),
          source: `${book?.bookName || ''} · 第${pp}页`,
          stemPreview: cleanStemPreview(cleanChineseMarkdownNoise(pg.bodyText)),
          hasImage: /!\[[^\]]*\]\([^)]+\)/.test(String(pg.bodyText || '')),
          hasAnswer: false,
          item: null,
        });
      }
    }

    // 2. 列出本页的可选题目，并精确绑定其真实所属篇目 unitId（不串篇！）
    const seenQOnPage = new Set();
    const unitExercisesOnPage = [];
    for (const u of units) {
      for (const ex of u.exercises) {
        if (ex.page === pp && !seenQOnPage.has(ex.qNum)) {
          seenQOnPage.add(ex.qNum);
          unitExercisesOnPage.push({ ex, unit: u });
        }
      }
    }
    // 兼容原书 pg.questions 登记的题号（保持顺序与既有测试一致）
    const orderedNums = Array.isArray(pg.questions) && pg.questions.length
      ? [...new Set([...pg.questions.map((x) => String(x).trim()).filter(Boolean), ...unitExercisesOnPage.map((x) => x.ex.qNum)])]
      : unitExercisesOnPage.map((x) => x.ex.qNum);

    for (const num of orderedNums) {
      const matched = unitExercisesOnPage.find((x) => x.ex.qNum === num) || null;
      out.push({
        kind: 'question',
        page: pp,
        qNum: num,
        qKey: String(num),
        unitId: matched?.unit?.id || '',
        passageTitle: matched?.unit?.title || '',
        title: `第 ${num} 题`,
        source: `${book?.bookName || ''} · 第${pp}页 · 第${num}题`,
        stemPreview: matched?.ex?.preview || extractQuestionPreview(pg.bodyText, num),
        hasImage: false,
        hasAnswer: false,
        item: null,
      });
    }
  }
  return out;
}

/**
 * 提取语文选段或单题的纯净载入内容（彻底隔离上一篇习题、清洗 Markdown 噪音）：
 * - kind === 'passage'：仅返回该篇完整纯净正文（跨页自动拼全，不含任何前后篇习题）；
 * - kind === 'question'：返回该题所属篇目的纯净正文 + 仅该道具体题目。
 */
export function extractChineseEntryPayload(book, entry) {
  if (!book || !entry) return { ok: false, error: '无效的文档条目' };
  const units = segmentChineseBookPassages(book);
  const unit = entry.unitId
    ? units.find((u) => u.id === entry.unitId)
    : units.find((u) => u.allPages.includes(Number(entry.page)));

  if (entry.kind === 'passage') {
    if (unit && unit.pureProse) {
      const span = unit.startPage === unit.endPage ? `第${unit.startPage}页` : `第${unit.startPage}–${unit.endPage}页`;
      return {
        ok: true,
        bookName: book.bookName || '',
        title: unit.title,
        source: `${book.bookName || ''} · ${span}`,
        text: unit.pureProse,
        rawText: unit.pureProse,
        pureProse: unit.pureProse,
        materials: splitClassicalMaterials(unit.pureProse),
        startPage: unit.startPage,
        endPage: unit.endPage,
        exercisesCount: unit.exercises.length,
      };
    }
    const pg = (book.pages || []).find((p) => Number(p.printedPage) === Number(entry.page));
    if (!pg) return { ok: false, error: `未找到第 ${entry.page} 页` };
    const cleaned = cleanChineseMarkdownNoise(pg.bodyText);
    return {
      ok: true,
      bookName: book.bookName || '',
      title: cleanChineseMarkdownNoise(entry.title || pg.title || `第 ${entry.page} 页`),
      source: entry.source || `${book.bookName || ''} · 第${entry.page}页`,
      text: cleaned,
      rawText: cleaned,
      pureProse: cleaned,
      startPage: Number(entry.page),
      endPage: Number(entry.page),
      exercisesCount: 0,
    };
  }

  // kind === 'question'：仅载入所属篇目纯净正文 + 该道具体题目
  const targetNum = String(entry.qNum || '').trim();
  if (unit) {
    const ex = unit.exercises.find((e) => e.qNum === targetNum && Number(e.page) === Number(entry.page))
      || unit.exercises.find((e) => e.qNum === targetNum);
    const combined = [unit.pureProse, ex ? ex.text : ''].filter(Boolean).join('\n\n');
    return {
      ok: true,
      bookName: book.bookName || '',
      title: `${unit.title} · 第 ${targetNum} 题`,
      source: entry.source || `${book.bookName || ''} · 第${entry.page}页 · 第${targetNum}题`,
      text: combined,
      rawText: combined,
      pureProse: unit.pureProse,
      questionText: ex?.text || '',
      startPage: unit.startPage,
      endPage: Number(entry.page),
    };
  }
  const pg = (book.pages || []).find((p) => Number(p.printedPage) === Number(entry.page));
  if (!pg) return { ok: false, error: `未找到第 ${entry.page} 页` };
  const cleaned = cleanChineseMarkdownNoise(pg.bodyText);
  return {
    ok: true,
    bookName: book.bookName || '',
    title: entry.title || `第 ${targetNum} 题`,
    source: entry.source || `${book.bookName || ''} · 第${entry.page}页 · 第${targetNum}题`,
    text: cleaned,
    rawText: cleaned,
    pureProse: cleaned,
    questionText: '',
    startPage: Number(entry.page),
    endPage: Number(entry.page),
  };
}

/**
 * 供「提取该页码范围全文并载入」使用：
 * - 自动剔除起始页上半截属于上一篇尾部的残余习题（例如选 76-78 页提取《左镰》时绝不混入 P76 顶部的鲁迅 7/8/9 题！）；
 * - 优先提取区间内完整篇目的纯净正文，并彻底清洗 Markdown 噪音。
 */
export function extractChineseRangeCleanText(book, startPage, endPage) {
  if (!book) return { ok: false, error: '未选择书籍' };
  const lo = Math.min(Number(startPage), Number(endPage));
  const hi = Math.max(Number(startPage), Number(endPage));
  const units = segmentChineseBookPassages(book);

  // 选取正文起点落在 [lo, hi] 内的独立篇目；若区间全在某篇中后段（如只选 P77），则取覆盖该页的篇目
  let matched = units.filter((u) => u.pureProse && u.startPage >= lo && u.startPage <= hi);
  if (!matched.length) {
    matched = units.filter((u) => u.pureProse && u.prosePages.some((p) => p >= lo && p <= hi));
  }
  if (matched.length) {
    const joined = matched.map((u) => u.pureProse).filter(Boolean).join('\n\n');
    const title = matched.length === 1 ? matched[0].title : `${matched[0].title}等${matched.length}篇`;
    return {
      ok: true,
      bookName: book.bookName || '',
      title,
      printedPages: [...new Set(matched.flatMap((u) => u.prosePages))].sort((a, b) => a - b),
      text: joined,
      rawText: joined,
    };
  }

  const pages = (book.pages || []).filter((p) => Number(p.printedPage) >= lo && Number(p.printedPage) <= hi);
  if (!pages.length) return { ok: false, error: `未找到第 ${lo}–${hi} 页` };
  const cleaned = cleanChineseMarkdownNoise(pages.map((p) => p.bodyText || '').join('\n\n'));
  return {
    ok: true,
    bookName: book.bookName || '',
    title: cleanChineseMarkdownNoise(pages[0].title || `${book.bookName} 第${lo}–${hi}页`),
    printedPages: pages.map((p) => Number(p.printedPage)),
    text: cleaned,
    rawText: cleaned,
  };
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
