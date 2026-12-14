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

/**
 * 解析「单框页码表达式」：支持单页数字与区间（`-` / `—` / `–` / `~` / `～` / `至` 全部兼容）。
 * - `12` → { start: 12, end: 12 }
 * - `3-5` / `3—5` / `3~5` / `3～5` / `3至5` → { start: 3, end: 5 }
 * - `5-3`（倒置）→ { start: 3, end: 5 }
 * - 空串或无法识别 → null
 * @returns {{start: number, end: number}|null}
 */
export function parsePageExprInput(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const nums = raw.match(/\d{1,4}/g);
  if (!nums || !nums.length) return null;
  const a = Number(nums[0]);
  const b = nums.length > 1 ? Number(nums[1]) : a;
  if (!Number.isFinite(a) || a <= 0) return null;
  if (!Number.isFinite(b) || b <= 0) return { start: a, end: a };
  return { start: Math.min(a, b), end: Math.max(a, b) };
}

/**
 * 「单框页码」→ 有效区间（越界收拢，并保留 clamped 标记）。
 * 与 resolvePageRange 同语义，只是输入从两个框合并为一个表达式。
 */
export function resolvePageRangeFromExpr(book, expr) {
  const { min, max } = getBookPageBounds(book);
  const parsed = parsePageExprInput(expr);
  if (!parsed) return { ok: false, reason: 'empty', min, max };
  const lo = Math.max(min, Math.min(max, parsed.start));
  const hi = Math.max(min, Math.min(max, parsed.end));
  return { ok: true, start: lo, end: hi, min, max, clamped: lo !== parsed.start || hi !== parsed.end };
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
const CN_QUESTION_START_RE = /^\s*(?:#{1,6}\s*)?(?:\*\*\s*)?(\d{1,2})\s*\\?\s*[.、．:：]\s*(?:\*\*\s*)?(.+)$/;
const CN_QUESTION_SIGNAL_RE = /(?:下列|请结合|请简要|请概括|请分析|根据材料|根据原文|结合文本|结合材料|把.*翻译|文中画|画波浪线|加点字|加点词|（\s*\d+\s*分\s*）|\(\s*\d+\s*分\s*\)|正确的一项|不正确的一项|恰当的一项|不恰当的一项|有怎样的作用|谈谈你的看法|有何不同|有哪些|如何塑造|简要说明|简要分析|补写|断句|句读|分析鉴赏|艺术技巧|相关内容|理解与分析|理解和分析|内容理解|概述|概括分析)/;
const CN_INLINE_OPTIONS_RE = /(?:^|\s)A\s*[.、．:：]\s*\S[\s\S]*?(?:\s)B\s*[.、．:：]\s*\S/;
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

/** 习题 / 答案行特征（用于正文校验时把它们从「正文」里剔除） */
const CN_EXERCISE_LINE_RE = /^\s*(?:\\?\*?\s*\d{1,2}\s*[.、．:：]|[A-D]\s*[.、．:：]|[（(]\s*\d{1,2}\s*[)）]|(?:答案|解析|译文|【\s*注\s*】|【\s*解析\s*】|参考答案))/;
const CN_EXERCISE_SIGNAL_RE = /(?:下列.{0,10}(?:正确|不正确|恰当|不恰当)的一项|对材料.{0,6}(?:理解|分析)|根据材料|结合(?:文本|材料)|把.{0,14}翻译成现代汉语|断句|补写|每空|简要(?:分析|概括)|概括分析|谈谈你的(?:看法|理解))/;
const CN_SCORE_TAIL_RE = /[（(]\s*\d{1,3}\s*分\s*[)）]/;

/**
 * 正文有效性校验：判断所选内容是否真的包含「文章正文」，
 * 而不是清一色选择题 / 简答题 / 答案 / 选项残留。
 * @returns {{ok: boolean, bodyChars: number, exerciseChars: number, reason: string}}
 */
export function validateChineseBodyText(text) {
  const cleaned = cleanChineseMarkdownNoise(text);
  const lines = cleaned.split('\n').map((l) => l.trim()).filter(Boolean);
  let bodyChars = 0;
  let exerciseChars = 0;
  for (const ln of lines) {
    const isExercise = CN_EXERCISE_LINE_RE.test(ln) || CN_EXERCISE_SIGNAL_RE.test(ln) || CN_SCORE_TAIL_RE.test(ln);
    const cjk = (ln.match(/[\u4e00-\u9fff]/g) || []).length;
    if (isExercise) exerciseChars += cjk;
    else bodyChars += cjk;
  }
  const ok = bodyChars >= 60 && bodyChars >= exerciseChars;
  return {
    ok,
    bodyChars,
    exerciseChars,
    reason: ok ? '' : (bodyChars < 60 ? 'exercise-only' : 'exercise-dominant'),
  };
}

function isLikelyChineseQuestionLine(rawLine, nextNonEmptyLines = []) {
  const s = String(rawLine || '')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .trim();
  if (!s || CN_SUBQ_LINE_RE.test(s) || CN_OPTION_LINE_RE.test(s)) return null;
  const m = s.match(CN_QUESTION_START_RE);
  if (!m) return null;
  const num = String(m[1]).trim();
  const body = String(m[2] || '').trim();
  const n = Number(num);
  if (!Number.isFinite(n) || n <= 0 || n > 30) return null;
  if (CN_QUESTION_SIGNAL_RE.test(body) || CN_INLINE_OPTIONS_RE.test(body)) return { num, body };
  const lookAhead = nextNonEmptyLines.slice(0, 3).join('\n');
  if (CN_OPTION_LINE_RE.test(lookAhead) || CN_SUBQ_LINE_RE.test(lookAhead)) {
    return { num, body };
  }
  return null;
}

/**
 * 语文（现代文 + 文言文）首尾双端彻底清题 + Markdown 噪音清洗：
 * - 剔除篇首残留的上一篇尾题、选项行、题组引导语（如 `7. 下列… A. B. C. D. 8. 9.` / `### 题组 2 阅读下面的文字，完成6\~9题。`）；
 * - 剔除篇尾紧跟的全部习题（含行首带空格的 `  6. 下列对小说相关内容的理解与分析…`、`7. 下列对小说艺术技巧…`、同行 A/B/C/D 选项、断句/选择/翻译/简答题）；
 * - 只保留纯净文章正文（含合理文末出处与简注）。
 */
export function stripChineseExercises(rawText) {
  const cleaned = cleanChineseMarkdownNoise(rawText);
  if (!cleaned) return '';
  const rawLines = cleaned.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!rawLines.length) return '';

  // ① 先剥离篇首残留的上篇尾题、选项行与题组提示语
  let start = 0;
  let sawLeadingExercise = false;
  while (start < rawLines.length) {
    const ln = rawLines[start];
    const next = rawLines.slice(start + 1, start + 4);
    if (CN_EXAM_INSTRUCTION_RE.test(ln) || CN_PASSAGE_START_RE.test(ln)) {
      start += 1;
      sawLeadingExercise = false;
      continue;
    }
    if (isLikelyChineseQuestionLine(ln, next) || CN_OPTION_LINE_RE.test(ln) || CN_SUBQ_LINE_RE.test(ln)) {
      start += 1;
      sawLeadingExercise = true;
      continue;
    }
    // 紧跟在篇首习题后的纯解析/分值残留继续剥离
    if (sawLeadingExercise && (CN_SCORE_TAIL_RE.test(ln) || CN_EXERCISE_SIGNAL_RE.test(ln))) {
      start += 1;
      continue;
    }
    break;
  }

  // ② 从正文起点向后扫描，遇到篇尾自带习题起点立即截断
  const kept = [];
  for (let i = start; i < rawLines.length; i++) {
    const ln = rawLines[i];
    const next = rawLines.slice(i + 1, i + 4);
    if (CN_EXAM_INSTRUCTION_RE.test(ln)) {
      // 正文尚未开始前的说明行跳过；正文已累积后遇到下一篇题组起点则截断
      if (kept.length > 0) break;
      continue;
    }
    if (isLikelyChineseQuestionLine(ln, next)) {
      break;
    }
    // 独立成行的选项块（连续 A./B.）紧跟正文末尾时也截断
    if (CN_OPTION_LINE_RE.test(ln) && kept.length > 0) {
      const look = next.join('\n');
      if (CN_OPTION_LINE_RE.test(look) || CN_INLINE_OPTIONS_RE.test(ln)) break;
    }
    // 防御同行末尾被 OCR 粘连的 `6. 下列对小说...` / `10. 下列对文中画波浪线...`
    const inlineQ = ln.match(/\s+(\d{1,2}\s*[.、．:：]\s*(?:下列|请结合|请简要|请分析|把.*翻译|文中画|画波浪线|根据材料)[\s\S]+)$/);
    if (inlineQ && inlineQ.index > 10) {
      const headPart = ln.slice(0, inlineQ.index).trim();
      if (headPart) kept.push(headPart);
      break;
    }
    kept.push(ln);
  }

  // 现代文尾部题目二次兜底截断（对文言文无副作用，命中现代文题干/选项特征才截）
  return stripModernReadingQuestions(kept.join('\n\n')).trim();
}

/* ==================== 现代文尾部配套习题彻底截断（专用） ==================== */

/** 现代文阅读题干信号词（出现在题号之后，判定为「题目」而非正文小节号） */
const MODERN_STEM_LEAD_RE = /(?:下列|阅读|结合|根据|请|分析|赏析|概括|简析|理解|联系|文章|小说|散文|作者|文本|材料|试|如何|为什么|怎样|赏析|判断|选出|下列各项|对(?:文中|材料|小说|散文|文章))/;
/** 现代文题干特征：分值、选择/判断、艺术技巧/内容理解等典型表述 */
const MODERN_STEM_SIGNAL_RE = /(?:（\s*\d+\s*分\s*）|\(\s*\d+\s*分\s*\)|不恰当的一项|不正确的一项|正确的一项|恰当的一项|理解与分析|理解和分析|艺术技巧|手法|思想内容|表达效果|有何作用|概括|赏析|简析|下列|选出|判断)/;
/** 现代文题号起始行：`6. 下列…`、`7．下列…`、`6、下列…`、`6) 下列…` */
const MODERN_QUESTION_STEM_RE = /^\s*(\d{1,2})\s*[.、．:：)）]\s*(?:\*\*)?\s*(.+)$/;
/** 选择题选项行：`A. …`、`B．…`、`C、…`、`D) …` */
const MODERN_OPTION_LINE_RE = /^\s*[A-D]\s*[.、．:：)）]\s*\S/;
/** 试题分隔/标题标记行 */
const MODERN_QUESTION_MARKER_RE = /^\s*[【\[]\s*(?:题目|阅读训练|思考与练习|思考·练习|练习题|随堂练习|课后练习|问题|习题|训练题)\s*[】\]]\s*$/;
/** 分类题目标题行（如「一、选择题」「二、简答题」「三、判断题」） */
const MODERN_QUESTION_SECTION_RE = /^\s*[一二三四五六七八九十]{1,2}\s*[、.．]\s*(?:选择|判断|简答|问答|填空|论述|阅读理解)题?\s*$/;
/** 现代文正文末尾出处/删改说明（严禁误删，须完整保留） */
const MODERN_SOURCE_LINE_RE = /(?:节选|摘编|摘|选|录|出)\s*自|有删改|有改动|有增删|（[^）]*删改[^）]*）|\([^)]*删改[^)]*\)|——\s*(?:选|摘自)/;

/**
 * 现代文尾部题目清洗：在正文末尾识别并完整截断配套试题区块。
 *
 * 覆盖常见高考/中考现代文阅读出题格式：
 * - 题号起始行：`6. 下列对小说相关内容的理解与分析，不恰当的一项是（）（3分）`
 * - 选择题选项：连续 `A.` / `B.` / `C.` / `D.`
 * - 分隔标记：`【题目】`、`【阅读训练】`、`【思考与练习】`、`一、选择题`、`二、简答题` 等
 *
 * 安全防误杀：
 * - 完整保留正文末尾出处与删改说明（`（节选自《……》，有删改）`、`——选自《……》`）；
 * - 绝不误伤正文内部的小节号（`一`、`（一）`、`1`/`2`/`3` 后跟正常文学段落而不带题干/分值/选项特征）。
 *
 * 判定策略：仅当某行「题号 + 题干信号」同时成立、且该行之后到文末**全部**为
 * 题目类行（题干 / 选项 / 分隔标记 / 分类标题 / 分值残留）时，才在此处截断；
 * 若其后仍出现正常正文段落，则视为正文内小节号，不予截断。
 */
export function stripModernReadingQuestions(rawText) {
  let s = String(rawText || '').replace(/\r\n?/g, '\n');
  if (!s.trim()) return '';
  // 基础 Markdown 噪音清洗（行首井号、HTML 注释、图片语法）
  s = s.replace(/<!--[\s\S]*?-->/g, '').replace(/!\[[^\]]*\]\([^)]+\)/g, '');
  const lines = s
    .split('\n')
    .map((l) => l.replace(/^\s*#{1,6}\s+/, '').trim());

  const isStem = (ln) => {
    if (!MODERN_QUESTION_STEM_RE.test(ln)) return false;
    const m = ln.match(MODERN_QUESTION_STEM_RE);
    const body = m ? String(m[2] || '').trim() : '';
    if (!body) return false;
    return MODERN_STEM_LEAD_RE.test(body) || MODERN_STEM_SIGNAL_RE.test(body);
  };
  const isOption = (ln) => MODERN_OPTION_LINE_RE.test(ln);
  const isMarker = (ln) => MODERN_QUESTION_MARKER_RE.test(ln) || MODERN_QUESTION_SECTION_RE.test(ln);
  const isQuestionish = (ln) => isStem(ln) || isOption(ln) || isMarker(ln);

  // 从末尾向前扫描，收集「连续的题目区块」：
  // 只要当前行是题目类行（题干 / 选项 / 分隔标记 / 分类标题），就归入题目区并继续向前；
  // 遇到第一个非题目类行（正文 / 出处说明）即停止，截断点 = 该行之后。
  // 这样可一次截断「题干 + 选项 + 下一题 + 选项 …」的完整连续区块，
  // 同时正文内部的小节号（无题干信号词）不会触发误判。
  let cut = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) {
    const ln = lines[i];
    if (!ln) continue; // 跳过空行（保留在正文/题目区之外不影响）
    if (isQuestionish(ln)) {
      cut = i; // 该行为题目区起点，继续向前找更早的题目行
      continue;
    }
    // 遇到非题目类行 → 题目区到此结束
    break;
  }

  // 截断点之前的正文需保留；截断点本身及其后全部丢弃
  const kept = lines.slice(0, cut).filter(Boolean);
  // 若截断点紧邻的前一行是正文末尾出处/删改说明，保留它（绝不误删）
  return kept.join('\n\n').trim();
}

const CHINESE_SEGMENT_CACHE = new WeakMap();

/** 明显不能当篇名的噪音（题组说明 / 阅读板块 / 纯页码 / 材料标号 / 分节标 / 书名 / 单独「基础」） */
const CN_BAD_TITLE_RE = /^(?:(?:基础|进阶|挑战)(?:题组)?|阅读\s*[ⅠⅡⅢⅣⅤ1-5]|第\s*\d+\s*页|\d+|材料[一二三四五1-5]|第[一二三四五六七八九十百\d]+[节回章部分]|【\s*注\s*】)$/;
const CN_BAD_TITLE_PREFIX_RE = /^(?:(?:基础|进阶|挑战)?题组|阅读\s*[ⅠⅡⅢⅣⅤ1-5]|第\s*\d+\s*页|材料[一二三四五1-5]|第[一二三四五六七八九十百\d]+[节回章部分]|【\s*注\s*】)/;
const CN_SOURCE_BOOK_PATTERNS = [
  /[（(]\s*(?:节选|摘编|改编|精选|取材|录|引|出|摘|选)\s*自[^）)\n]*?《([^》\n]{2,36})》/,
  /[（(]\s*(?:[\[【][^\]】\n]{1,8}[\]】]\s*)?[\u4e00-\u9fff·]{1,10}\s*《([^》\n]{2,36})》(?:[，,、]\s*[^）)\n]{0,16})?\s*[）)]/,
  /(?:节选|摘编|改编|摘|选)\s*自[^《\n]{0,16}《([^》\n]{2,36})》/,
];
const CN_SOURCE_PLAIN_RE = /[（(]?\s*(?:节选|摘编|选)\s*自\s*([^\s，,。；;、）)\n《》]{2,20})/;

const CN_MATERIAL_MARKER_LINE_RE = /^(?:【\s*(?:材料[一二三四五1-5]|甲|乙|丙|丁)\s*】|材料[一二三四五1-5]\s*[:：]?|[甲乙丙丁]\s*[:：]?)$/;
const CN_STANDALONE_SOURCE_LINE_RE = /^[（(]?\s*(?:节选|摘编|改编|精选|取材|录|引|出|摘|选)\s*自/;

function extractBookTitleFromCitationLine(lineStr, isBad) {
  const s = String(lineStr || '');
  for (const re of CN_SOURCE_BOOK_PATTERNS) {
    const m = s.match(re);
    if (m && m[1] && !isBad(m[1])) return `《${m[1].trim()}》`;
  }
  const pm = s.match(CN_SOURCE_PLAIN_RE);
  if (pm && pm[1] && !isBad(pm[1])) return `《${pm[1].trim()}》`;
  return '';
}

/**
 * 提取语文篇目的真实标题（严格按优先级）：
 * ① 若本篇为单篇/单材料且文末已有明确出处 `选自……《XXX》`（如 `选自欧阳修《琴说》`），
 *    同时本篇无独立主标题（或篇首残留了同页上一篇材料的《送杨寘序》/出处），优先取本篇文末《XXX》作标题，绝不串篇；
 * ② 优先取原文自身的独立文章标题（如 `左镰（节选）`、`《六国论》`）；
 * ③ 若原文无独立标题，自动从文末出处标注提取篇名/书名（匹配 `（选自/节选自/摘编自/作者《…》）`、`选自…`）；
 * ④ 严禁把整本教辅书名、页码或「基础」当标题。
 */
export function extractChinesePassageTitle({ proseLines = [], pureLines = [], startPage = 0, bookName = '' } = {}) {
  const isBad = (t) => {
    const s = String(t || '').trim();
    if (!s || s.length < 2) return true;
    if (CN_BAD_TITLE_RE.test(s) || CN_BAD_TITLE_PREFIX_RE.test(s)) return true;
    if (bookName && (s === bookName || s.includes(bookName))) return true;
    if (/202\d.*(?:语文|陈焕文|高考)/.test(s)) return true;
    if (/^[（(]?\s*(?:节选|摘编|改编|选|出|摘)\s*自/.test(s)) return true;
    return false;
  };

  const rawPure = (pureLines || []).map((l) => String(l || '').trim()).filter(Boolean);
  const rawProse = (proseLines || []).filter(Boolean);

  // 判断是否为完整多材料题组（同时含 >=2 个材料标记，如 P155 甲+乙、P156 材料一+材料二）
  const materialMarkerIndices = [];
  rawPure.forEach((ln, idx) => {
    if (CN_MATERIAL_MARKER_LINE_RE.test(ln)) materialMarkerIndices.push(idx);
  });
  const isMultiMaterialUnit = materialMarkerIndices.length >= 2;

  // 若为单篇/单材料，剔除篇首残留的上一篇尾标题或上一篇出处行（如单材料前的 `材料二：` 之前行或篇首孤立的 `（选自《送杨寘序》）`）
  let effPure = rawPure;
  let effProse = rawProse;
  if (!isMultiMaterialUnit) {
    let trimIdx = 0;
    if (materialMarkerIndices.length === 1 && materialMarkerIndices[0] <= 4) {
      trimIdx = materialMarkerIndices[0] + 1;
    }
    // 检查前 3 行是否存在上一篇残留的出处落款（后面仍有正文）
    for (let i = trimIdx; i < Math.min(rawPure.length - 1, trimIdx + 3); i++) {
      if (CN_STANDALONE_SOURCE_LINE_RE.test(rawPure[i])) {
        trimIdx = i + 1;
      }
    }
    if (trimIdx > 0 && trimIdx < rawPure.length) {
      effPure = rawPure.slice(trimIdx);
      const firstKept = effPure[0];
      const pStart = rawProse.findIndex((it) => !it.isInstruction && String(it.clean || '').trim() === firstKept);
      if (pStart >= 0) effProse = rawProse.slice(pStart);
    }
  }

  // 从本篇文末（倒序扫描最后 4 行）提取明确的 `选自……《XXX》` 出处标题
  let tailSourceTitle = '';
  if (!isMultiMaterialUnit && effPure.length) {
    const tailStart = Math.max(0, effPure.length - 4);
    for (let i = effPure.length - 1; i >= tailStart; i--) {
      const hit = extractBookTitleFromCitationLine(effPure[i], isBad);
      if (hit) {
        tailSourceTitle = hit;
        break;
      }
    }
  }

  // ① 篇首标题行：先找强标题（含《》或「节选/选段」），再退回普通短标题
  const heads = effProse
    .slice(0, 8)
    .filter((it) => it && !it.isInstruction && it.isHeading)
    .map((it) => String(it.clean || '').trim())
    .filter((t) => t && !isBad(t) && t.length <= 32 && !CN_SUBSECTION_RE.test(t));

  // 若文末已明确有 `选自……《XXX》`，排除篇首残留的异名《YYY》串篇标题（如上一篇《送杨寘序》）
  const isConflictingLeakedBookTitle = (cand) => {
    if (!tailSourceTitle) return false;
    const trimmed = String(cand || '').trim();
    if (/^《[^》]{2,32}》$/.test(trimmed) && trimmed !== tailSourceTitle) return true;
    return false;
  };

  const validHeads = heads.filter((t) => !isConflictingLeakedBookTitle(t));
  const strong = validHeads.find((t) => /[《》]|（节选）|\(节选\)/.test(t));
  if (strong) return strong;
  if (validHeads.length) {
    // 若仅有普通短标题且它恰好是上一篇异名标题（紧跟文末又有明确的 `选自……《XXX》`），仍优先采信非节选冲突标题检查
    const h0 = validHeads[0];
    if (!tailSourceTitle || tailSourceTitle.includes(h0) || h0.includes('节选')) {
      return h0;
    }
    return tailSourceTitle;
  }

  // 无 Markdown heading 时的独立首行文章标题（如纯粘贴的 `左镰（节选）`、`《六国论》`）
  const firstTwo = effPure.slice(0, 2).map((l) => String(l || '').trim()).filter(Boolean);
  for (const s of firstTwo) {
    if (isBad(s)) continue;
    if (isConflictingLeakedBookTitle(s)) continue;
    if (/^《[^》]{2,32}》$/.test(s)) return s;
    const m = s.match(/^([^，。；：！？]{2,24})(?:[（(]节选[）)])$/);
    if (m && !isBad(m[1])) return s;
  }

  // ② 本篇文末明确出处标注（`选自欧阳修《琴说》`）优先于全文顺扫，绝不误抓上一篇出处
  if (tailSourceTitle) return tailSourceTitle;

  // ③ 多材料题组或普通篇目：按顺序扫描出处落款
  for (const ln of effPure) {
    const hit = extractBookTitleFromCitationLine(ln, isBad);
    if (hit) return hit;
  }
  for (const ln of effPure) {
    const s = String(ln || '').trim();
    if (/^《[^》]{2,32}》$/.test(s) && !isBad(s)) return s;
    const m = s.match(/^([^，。；：]{2,24})（节选）$/);
    if (m && !isBad(m[1])) return s;
  }

  // ④ 正文首句兜底（剔除材料标号前缀）
  const firstBody = effPure.find((l) => l && !isBad(l) && l.length >= 2) || '';
  const fallback = firstBody.replace(/^(?:材料[一二三四五1-5][：:]\s*)/, '').slice(0, 22).trim();
  return fallback || `第 ${startPage || 1} 页选段`;
}

/** 便捷入口：直接从原始语文文本提取规范标题 */
export function extractCleanChineseTitle(rawText, { bookName = '', startPage = 1 } = {}) {
  const lines = String(rawText || '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  const proseLines = lines.map((raw) => ({
    raw,
    isHeading: /^\s*#{1,6}\s+/.test(raw),
    isInstruction: CN_EXAM_INSTRUCTION_RE.test(raw),
    clean: cleanChineseMarkdownNoise(raw),
  }));
  const pureLines = proseLines.filter((x) => !x.isInstruction).map((x) => x.clean).filter(Boolean);
  return extractChinesePassageTitle({ proseLines, pureLines, startPage, bookName });
}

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
    // 提取干净篇名：优先真实标题（如《左镰（节选）》），无标题则取节选出处名（如《将苑·将材》）
    const pureLines = cur.proseLines
      .filter((item) => !item.isInstruction)
      .map((item) => item.clean)
      .filter(Boolean);
    const pickedTitle = extractChinesePassageTitle({
      proseLines: cur.proseLines,
      pureLines,
      startPage: cur.startPage,
      bookName: book.bookName || '',
    });

    const pureProse = stripChineseExercises(pureLines.join('\n\n').trim());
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
        // 严禁把书名 /「基础题组」/「第 N 页」当标题：噪音标题一律改用正文首句兜底
        const bodyClean = cleanChineseMarkdownNoise(pg.bodyText);
        const safeTitle = rawTitle && !CN_BAD_TITLE_RE.test(rawTitle) && rawTitle !== (book?.bookName || '')
          ? rawTitle
          : extractChinesePassageTitle({
            pureLines: bodyClean.split('\n').map((t) => t.trim()).filter(Boolean),
            startPage: pp,
            bookName: book?.bookName || '',
          });
        out.push({
          kind: 'passage',
          page: pp,
          endPage: pp,
          qNum: '',
          qKey: '',
          unitId: '',
          title: safeTitle.slice(0, 24),
          source: `${book?.bookName || ''} · 第${pp}页`,
          stemPreview: cleanStemPreview(bodyClean),
          hasImage: /!\[[^\]]*\]\([^)]+\)/.test(String(pg.bodyText || '')),
          hasAnswer: false,
          item: null,
        });
      }
    }

    // 2. 列出本页的可选题目，并精确绑定其真实所属篇目 unitId（不串篇！）
    const seenQOnPage = new Set();
    const unitExercisesOnPage = [];
    // 篇首残留剔除：本页若同时开启了新篇目，则页首属于「上一篇」的尾题一律剔除
    // （如 P76 上半截的 7/8/9 题属于《非攻》，绝不能在《左镰（节选）》的候选列表里出现）
    const startsNewUnit = units.some((u) => u.pureProse && u.startPage === pp);
    const contaminatedNums = new Set();
    for (const u of units) {
      for (const ex of u.exercises) {
        if (ex.page !== pp) continue;
        if (startsNewUnit && u.startPage < pp) {
          contaminatedNums.add(String(ex.qNum));
          continue;
        }
        if (seenQOnPage.has(ex.qNum)) continue;
        seenQOnPage.add(ex.qNum);
        unitExercisesOnPage.push({ ex, unit: u });
      }
    }
    // 兼容原书 pg.questions 登记的题号（保持顺序与既有测试一致），但同样剔除篇首残留题号
    const registeredNums = (Array.isArray(pg.questions) ? pg.questions : [])
      .map((x) => String(x).trim())
      .filter((n) => n && !contaminatedNums.has(n));
    const orderedNums = registeredNums.length
      ? [...new Set([...registeredNums, ...unitExercisesOnPage.map((x) => x.ex.qNum)])]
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
      const bodyCheck = validateChineseBodyText(unit.pureProse);
      return {
        ok: true,
        bodyValid: bodyCheck.ok,
        bodyCheck,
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
    const cleaned = stripChineseExercises(pg.bodyText);
    const pageCheck = validateChineseBodyText(cleaned);
    return {
      ok: true,
      bodyValid: pageCheck.ok,
      bodyCheck: pageCheck,
      bookName: book.bookName || '',
      title: extractCleanChineseTitle(cleaned, { bookName: book.bookName || '', startPage: Number(entry.page) }),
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
    const qCheck = validateChineseBodyText(unit.pureProse);
    return {
      ok: true,
      bodyValid: qCheck.ok,
      bodyCheck: qCheck,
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
  const qPageCheck = validateChineseBodyText(cleaned);
  return {
    ok: true,
    bodyValid: qPageCheck.ok,
    bodyCheck: qPageCheck,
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
    const joined = matched.map((u) => stripChineseExercises(u.pureProse)).filter(Boolean).join('\n\n');
    const title = matched.length === 1 ? matched[0].title : `${matched[0].title}等${matched.length}篇`;
    const bodyCheck = validateChineseBodyText(joined);
    return {
      ok: true,
      bodyValid: bodyCheck.ok,
      bodyCheck,
      bookName: book.bookName || '',
      title,
      printedPages: [...new Set(matched.flatMap((u) => u.prosePages))].sort((a, b) => a - b),
      text: joined,
      rawText: joined,
    };
  }

  const pages = (book.pages || []).filter((p) => Number(p.printedPage) >= lo && Number(p.printedPage) <= hi);
  if (!pages.length) return { ok: false, error: `未找到第 ${lo}–${hi} 页` };
  const cleaned = stripChineseExercises(pages.map((p) => p.bodyText || '').join('\n\n'));
  const rawCheck = validateChineseBodyText(cleaned);
  return {
    ok: true,
    // 区间内没有匹配到任何语义篇目 → 说明这段页码全是习题 / 答案，视为无正文
    bodyValid: false,
    bodyCheck: rawCheck,
    bookName: book.bookName || '',
    title: extractCleanChineseTitle(cleaned, { bookName: book.bookName || '', startPage: lo }),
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
