/**
 * 本地教辅智能解析与指纹拆解底座（四科统一 Schema + 语文/英语轻量化解析引擎）
 * - 统一 BookPackage & QuestionRecord 数据外壳（预留理科 figures / models / methods / skeleton 槽位与 syncStatus: 'local_only'）
 * - 三通道解析：MinerU .zip / 原生文字层 PDF / Markdown & TXT
 * - 印刷页码自动识别 + 基准偏移/分段锚点校准
 * - 大题号切分 + 小问/跨页续段合并 + 语/英跨页原文绑定
 * - 文科 <=300 字轻量化指纹 Prompt、解析、实时字数校验与 Mock 试跑数据
 */
import { db } from './db.js';
import { listZipEntries, extractZipEntryText } from './zip.js';
import { openPdf, inspectPdfDensity, extractPdfPagesWithLayout } from './pdf.js';

export const MAX_FINGERPRINT_CHARS = 300;

/**
 * 理科指纹（物理 / 数学）纳入字数统计的字段。
 * 与 `assets/bank/full_md_books.json` 现有 687 条指纹结构同构。
 */
export const STEM_FINGERPRINT_FIELDS = Object.freeze([
  'leadModel',
  'supportModels',
  'subPattern',
  'tools',
  'pitfalls',
  'triggerSignals',
  'crossCuts',
  'knowledgePoints',
  'skeleton',
  'examOrigin',
]);

/**
 * 统计指纹总字数（不含空白）。
 *
 * 同时覆盖两套结构：
 * - 文科（语文 / 英语）：genre / abilityTags / pitfalls / corePoint；
 * - 理科（物理 / 数学）：STEM_FINGERPRINT_FIELDS 全部字段。
 * 另一套结构缺失的字段计 0，因此既有文科指纹的字数结果**完全不变**。
 *
 * @param {object} fp
 * @returns {number}
 */
export function calcFingerprintChars(fp = {}) {
  const parts = [
    // ---- 文科四项（既有口径，保持不变） ----
    String(fp.genre || ''),
    Array.isArray(fp.abilityTags) ? fp.abilityTags.join('') : '',
    Array.isArray(fp.pitfalls) ? fp.pitfalls.join('') : '',
    String(fp.corePoint || ''),
    // ---- 理科字段（新增） ----
    String(fp.leadModel || ''),
    Array.isArray(fp.supportModels) ? fp.supportModels.join('') : '',
    String(fp.subPattern || ''),
    Array.isArray(fp.tools) ? fp.tools.join('') : '',
    Array.isArray(fp.triggerSignals) ? fp.triggerSignals.join('') : '',
    Array.isArray(fp.crossCuts) ? fp.crossCuts.join('') : '',
    Array.isArray(fp.knowledgePoints) ? fp.knowledgePoints.join('') : '',
    String(fp.skeleton || ''),
    String(fp.examOrigin || ''),
  ];
  return parts.join('').replace(/\s+/g, '').length;
}

/**
 * 校验一条理科指纹是否合规（同构 + 去壳 + 字数）。
 *
 * @param {object} fp
 * @param {{maxChars?: number}} [opts]
 * @returns {{ok: boolean, charCount: number, issues: string[]}}
 */
export function validateStemFingerprint(fp = {}, { maxChars = MAX_FINGERPRINT_CHARS } = {}) {
  const issues = [];
  const charCount = calcFingerprintChars(fp);

  if (!String(fp.leadModel || '').trim()) issues.push('缺少 leadModel（主角模型）');
  if (!Array.isArray(fp.pitfalls) || !fp.pitfalls.length) issues.push('缺少 pitfalls（至少 1 个坑点）');
  if (!Array.isArray(fp.tools) || !fp.tools.length) issues.push('缺少 tools（至少 1 个核心方法）');

  const d = Number(fp.difficulty);
  if (!Number.isInteger(d) || d < 1 || d > 5) issues.push('difficulty 必须是 1–5 的整数');

  const sk = String(fp.skeleton || '').trim();
  if (!sk) {
    issues.push('缺少 skeleton（去壳骨架）');
  } else if (/^<!--[\s\S]*-->$/.test(sk)) {
    issues.push('skeleton 是退化的页码注释，不是去壳骨架');
  }

  if (charCount > maxChars) issues.push(`指纹总字数 ${charCount} 超过上限 ${maxChars}`);

  return { ok: issues.length === 0, charCount, issues };
}

/**
 * 自动提取括号内的真题/模考出处（如（2024·新课标Ⅰ卷）），无则返回「教辅原题」
 */
export function extractExamOrigin(text = '') {
  const head = String(text || '').slice(0, 140);
  const m = head.match(/[（(]\s*((?:19|20)\d{2}[^）)]{1,28}(?:卷|模|联考|统考|调研|真题|高考|质检|测试|模拟)[^）)]{0,12})\s*[）)]/);
  if (m && m[1]) return m[1].replace(/\s+/g, '');
  const m2 = head.match(/[（(]\s*((?:19|20)\d{2}\s*[·•\-—]\s*[^）)]{2,24})\s*[）)]/);
  if (m2 && m2[1]) return m2[1].replace(/\s+/g, '');
  return '教辅原题';
}

/**
 * 自动生成 8–15 字简明题目标题
 */
export function buildShortTitle(questionNum, stem = '', genre = '') {
  const clean = String(stem || '')
    .replace(/[（(]\s*(?:19|20)\d{2}[^）)]{1,32}[）)]/g, '')
    .replace(/^(?:第\s*\d+\s*题|例\s*\d+|\d+\s*[.、．)])\s*/u, '')
    .replace(/\s+/g, '')
    .replace(/[“”"'《》【】]/g, '');
  const prefix = questionNum ? `第${questionNum}题·` : '';
  const body = clean.slice(0, Math.max(6, 14 - prefix.length));
  const raw = `${prefix}${body || genre || '综合训练'}`;
  return raw.length > 15 ? raw.slice(0, 15) : raw.length < 8 ? `${raw}·精练`.slice(0, 15) : raw;
}

/**
 * 从页脚行数组中识别独立印刷页码（支持左下/右下角纯数字或 “- 44 -” / “第44页”）
 */
export function detectPrintedPageFromFooter(footerLines = []) {
  for (const raw of footerLines) {
    const s = String(raw || '').trim();
    if (!s || /第\s*\d+\s*章|单元|专题|20\d{2}/.test(s)) continue;
    const m = s.match(/^(?:[-—·•第\s]*)?(\d{1,4})(?:[\s页\-—·•]*)$/);
    if (m) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 2000) return n;
    }
  }
  return null;
}

/**
 * 按「书本第 basePrintedPage 页 = PDF 第 basePdfPage 页」及分段锚点换算真实印刷页码
 */
export function resolvePrintedPage(pdfPage, { basePdfPage = 1, basePrintedPage = 1, pageAnchors = [] } = {}) {
  const p = Number(pdfPage) || 1;
  const sortedAnchors = [...(pageAnchors || [])]
    .filter((a) => Number.isFinite(Number(a.pdfPage)) && Number.isFinite(Number(a.printedPage)))
    .sort((a, b) => Number(b.pdfPage) - Number(a.pdfPage));

  for (const anc of sortedAnchors) {
    if (p >= Number(anc.pdfPage)) {
      return Number(anc.printedPage) + (p - Number(anc.pdfPage));
    }
  }
  return Number(basePrintedPage) + (p - Number(basePdfPage));
}

/**
 * 创建统一四科 BookPackage 对象（预留 syncStatus: 'local_only'）
 */
export function createBookPackage({
  id = null,
  bookName = '未命名电子教辅',
  subject = 'chinese',
  sourceChannel = 'native_pdf',
  basePdfPage = 1,
  basePrintedPage = 1,
  pageAnchors = [],
  totalPdfPages = 0,
  parsedRange = { startPdfPage: 1, endPdfPage: 2 },
  passages = [],
} = {}) {
  const now = Date.now();
  return {
    id: id || `book-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    bookName: String(bookName || '未命名电子教辅').trim(),
    subject,
    sourceChannel,
    pageOffset: Number(basePdfPage) - Number(basePrintedPage),
    basePdfPage: Number(basePdfPage) || 1,
    basePrintedPage: Number(basePrintedPage) || 1,
    pageAnchors: Array.isArray(pageAnchors) ? pageAnchors : [],
    totalPdfPages: Number(totalPdfPages) || 0,
    parsedRange,
    passages: Array.isArray(passages) ? passages : [],
    syncStatus: 'local_only',
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * 创建统一四科 QuestionRecord 对象（提前预留理科 figures / models / methods / skeleton 槽位）
 */
export function createQuestionRecord({
  id = null,
  bookId = '',
  bookName = '',
  pdfPage = 1,
  printedPage = 1,
  questionNum = '1',
  passageId = null,
  examOrigin = null,
  title = '',
  stem = '',
  subject = 'chinese',
  format = 'choice',
  difficulty = 3,
  hasFigure = false,
  figures = [],
  fingerprint = {},
} = {}) {
  const now = Date.now();
  const fp = {
    genre: String(fingerprint.genre || '').trim(),
    abilityTags: Array.isArray(fingerprint.abilityTags) ? fingerprint.abilityTags.map((x) => String(x).trim()).filter(Boolean) : [],
    pitfalls: Array.isArray(fingerprint.pitfalls) ? fingerprint.pitfalls.map((x) => String(x).trim()).filter(Boolean) : [],
    corePoint: String(fingerprint.corePoint || '').trim(),
    charCount: 0,
    // 预留第二步理科槽位（物理母模型 / 数学工具箱 / 推导骨架），确保零重构
    models: Array.isArray(fingerprint.models) ? fingerprint.models : [],
    methods: Array.isArray(fingerprint.methods) ? fingerprint.methods : [],
    skeleton: String(fingerprint.skeleton || ''),
  };
  fp.charCount = calcFingerprintChars(fp);

  return {
    id: id || `bq-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    bookId,
    pdfPage: Number(pdfPage) || 1,
    location: {
      bookName: String(bookName || '').trim(),
      printedPage: Number(printedPage) || 1,
      questionNum: String(questionNum || '1').trim(),
      passageId: passageId || null,
    },
    examOrigin: examOrigin || extractExamOrigin(stem),
    title: String(title || '').trim() || buildShortTitle(questionNum, stem, fp.genre),
    stem: String(stem || '').trim(),
    meta: {
      subject,
      format,
      difficulty: Math.max(1, Math.min(5, Number(difficulty) || 3)),
      hasFigure: Boolean(hasFigure),
    },
    figures: Array.isArray(figures) ? figures : [],
    fingerprint: fp,
    syncStatus: 'local_only',
    createdAt: now,
  };
}

/* ==================== 通道 A：MinerU .zip 解析 ==================== */
export async function parseMinerUZip(file, { startPdfPage = 1, endPdfPage = 2 } = {}) {
  const zipCtx = await listZipEntries(file);
  const contentEntry = zipCtx.entries.find((e) => /(?:^|\/)[^/]*content_list\.json$/i.test(e.name));
  const middleEntry = zipCtx.entries.find((e) => /(?:^|\/)[^/]*middle\.json$/i.test(e.name));
  const mdEntry = zipCtx.entries.find((e) => /\.md$/i.test(e.name));

  if (!contentEntry && !middleEntry && !mdEntry) {
    throw new Error('压缩包内未找到 MinerU 的 content_list.json / middle.json / .md 文件');
  }

  const pageMap = new Map();
  const ensurePage = (pNo) => {
    if (!pageMap.has(pNo)) {
      pageMap.set(pNo, { pdfPage: pNo, bodyLines: [], footerLines: [], detectedPrintedPage: null });
    }
    return pageMap.get(pNo);
  };

  let maxPage = 1;

  // 1) 从 middle.json 优先提取页脚/丢弃块中的真实印刷页码
  if (middleEntry) {
    try {
      const mid = JSON.parse(await extractZipEntryText(zipCtx, middleEntry));
      const pdfInfo = Array.isArray(mid?.pdf_info) ? mid.pdf_info : [];
      maxPage = Math.max(maxPage, pdfInfo.length);
      pdfInfo.forEach((pObj, idx) => {
        const pNo = (Number.isFinite(Number(pObj?.page_idx)) ? Number(pObj.page_idx) : idx) + 1;
        const rec = ensurePage(pNo);
        const discarded = Array.isArray(pObj?.discarded_blocks) ? pObj.discarded_blocks : [];
        for (const blk of discarded) {
          const lines = Array.isArray(blk?.lines) ? blk.lines : [];
          for (const ln of lines) {
            const txt = (ln?.spans || []).map((sp) => sp.content || '').join('').trim();
            if (txt) rec.footerLines.push(txt);
          }
        }
        rec.detectedPrintedPage = detectPrintedPageFromFooter(rec.footerLines);
      });
    } catch {
      /* middle.json 容错忽略 */
    }
  }

  // 2) 从 content_list.json 提取正文段落
  if (contentEntry) {
    const arr = JSON.parse(await extractZipEntryText(zipCtx, contentEntry));
    if (Array.isArray(arr)) {
      for (const item of arr) {
        const pNo = (Number(item?.page_idx) || 0) + 1;
        maxPage = Math.max(maxPage, pNo);
        const rec = ensurePage(pNo);
        if (item?.type === 'text' && item.text) {
          const txt = String(item.text).trim();
          if (txt) rec.bodyLines.push(txt);
        } else if (item?.type === 'discarded' && item.text) {
          rec.footerLines.push(String(item.text).trim());
          if (!rec.detectedPrintedPage) {
            rec.detectedPrintedPage = detectPrintedPageFromFooter(rec.footerLines);
          }
        }
      }
    }
  } else if (mdEntry) {
    const mdText = await extractZipEntryText(zipCtx, mdEntry);
    return parseMarkdownOrTxtText(mdText, { startPage: startPdfPage, endPage: endPdfPage, channel: 'mineru_zip' });
  }

  const s = Math.max(1, Math.min(Number(startPdfPage) || 1, maxPage));
  const e = Math.max(s, Math.min(Number(endPdfPage) || s + 1, maxPage));
  const pages = [];
  for (let p = s; p <= e; p++) {
    const rec = ensurePage(p);
    pages.push({
      pdfPage: p,
      bodyLines: rec.bodyLines,
      footerLines: rec.footerLines,
      detectedPrintedPage: rec.detectedPrintedPage ?? detectPrintedPageFromFooter(rec.footerLines),
      rawText: rec.bodyLines.join('\n'),
    });
  }

  return {
    channel: 'mineru_zip',
    totalPdfPages: maxPage,
    pages,
    densityInfo: {
      foundFiles: [contentEntry?.name, middleEntry?.name].filter(Boolean),
    },
  };
}

/* ==================== 通道 B：原生文字层 PDF 解析 ==================== */
export async function inspectAndParseNativePdf(file, { startPdfPage = 1, endPdfPage = 2 } = {}) {
  const doc = await openPdf(file);
  try {
    const density = await inspectPdfDensity(doc, 3);
    if (!density.isNativeText) {
      return {
        ok: false,
        needsMinerU: true,
        densityInfo: density,
        error: `抽检 ${density.sampledPages.length} 页平均仅提取到 ${density.avgChars} 字，疑似扫描图片版 PDF，请先用 MinerU 导出 .zip 后走「通道 A」解析。`,
      };
    }
    const rawPages = await extractPdfPagesWithLayout(doc, startPdfPage, endPdfPage);
    const pages = rawPages.map((p) => ({
      ...p,
      detectedPrintedPage: detectPrintedPageFromFooter(p.footerLines),
    }));
    return {
      ok: true,
      channel: 'native_pdf',
      totalPdfPages: density.totalPages,
      densityInfo: density,
      pages,
    };
  } finally {
    doc.destroy?.();
  }
}

/* ==================== 通道 C：Markdown / TXT 解析 ==================== */
export function parseMarkdownOrTxtText(text, { startPage = 1, endPage = 2, channel = 'markdown_txt' } = {}) {
  const raw = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!raw) {
    return { channel, totalPdfPages: 0, pages: [] };
  }

  // 支持按 --- Page X --- / === 第X页 === / \f 切分页面
  const splitRegex = /\n?(?:^|\n)(?:[-=]{3,}\s*(?:Page|第)\s*(\d+)\s*(?:页)?\s*[-=]{3,}|<!--\s*page\s*:\s*(\d+)\s*-->|\f)\s*\n?/gi;
  const chunks = [];
  let lastIndex = 0;
  let currentLabel = 1;
  let match;

  while ((match = splitRegex.exec(raw)) !== null) {
    const piece = raw.slice(lastIndex, match.index).trim();
    if (piece) {
      chunks.push({ pdfPage: chunks.length + 1, printedHint: currentLabel, text: piece });
    }
    const nextNum = Number(match[1] || match[2]);
    currentLabel = Number.isFinite(nextNum) && nextNum > 0 ? nextNum : chunks.length + 2;
    lastIndex = splitRegex.lastIndex;
  }
  const tail = raw.slice(lastIndex).trim();
  if (tail) {
    chunks.push({ pdfPage: chunks.length + 1, printedHint: chunks.length ? currentLabel : null, text: tail });
  }

  const totalPdfPages = chunks.length;
  const s = Math.max(1, Math.min(Number(startPage) || 1, totalPdfPages));
  const e = Math.max(s, Math.min(Number(endPage) || totalPdfPages, totalPdfPages));
  const pages = chunks.slice(s - 1, e).map((ch) => {
    const bodyLines = ch.text.split('\n').map((l) => l.trim()).filter(Boolean);
    return {
      pdfPage: ch.pdfPage,
      bodyLines,
      footerLines: ch.printedHint ? [String(ch.printedHint)] : [],
      detectedPrintedPage: ch.printedHint,
      rawText: ch.text,
    };
  });

  return { channel, totalPdfPages, pages };
}

/* ==================== 核心切题与跨页原文绑定引擎 ==================== */
const PASSAGE_HEADER_RE = /^(?:(?:（[一二三四五六七八九十]+）|[一二三四五六七八九十]+、)\s*)?(?:现代文阅读|文言文阅读|古代诗歌阅读|语言文字运用|阅读下面的文字|阅读下面文字|阅读下面的文言文|阅读理解|Passage\s*[A-Z0-9]+|Text\s*\d+|阅读[一二三四五1-5]|材料[一二三四])/i;
const MAIN_Q_RE = /^(?:(例\s*\d+|阅读[一二三四五\d]+)|第\s*(\d{1,3})\s*题|(\d{1,3})\s*[.、．])(?:\s*)(.*)$/;
const SUB_Q_RE = /^(?:[（(]\s*\d+\s*[)）]|[①②③④⑤⑥⑦⑧]|[A-D]\s*[.、．])/;

export function segmentLiberalPages(
  pages,
  {
    bookId = '',
    bookName = '未命名电子教辅',
    subject = 'chinese',
    basePdfPage = 1,
    basePrintedPage = 1,
    pageAnchors = [],
  } = {}
) {
  const passages = [];
  const questions = [];

  let activePassage = null;
  let inPassageBody = false;
  let activeQ = null;
  let psgSeq = 0;

  const flushQuestion = () => {
    if (!activeQ) return;
    const stem = activeQ.lines.join('\n').trim();
    if (stem) {
      const hasOptions = /(?:^|\n)\s*A[.、．]/.test(stem) && /(?:^|\n)\s*B[.、．]/.test(stem);
      const hasSubQ = /[（(]\s*1\s*[)）]/.test(stem) && /[（(]\s*2\s*[)）]/.test(stem);
      const format = hasOptions ? 'choice' : hasSubQ ? 'reading_group' : 'subjective';
      questions.push(
        createQuestionRecord({
          bookId,
          bookName,
          pdfPage: activeQ.pdfPage,
          printedPage: activeQ.printedPage,
          questionNum: activeQ.questionNum,
          passageId: activeQ.passageId,
          stem,
          subject,
          format,
          fingerprint: { genre: activeQ.genre || '' },
        })
      );
    }
    activeQ = null;
  };

  for (const pg of pages) {
    const printedPage = resolvePrintedPage(pg.pdfPage, { basePdfPage, basePrintedPage, pageAnchors });
    const lines = pg.bodyLines || [];

    for (const rawLine of lines) {
      const line = String(rawLine || '').trim();
      if (!line) continue;

      // 1. 检测阅读原文引导块（开启新的跨页原文，不打断已收集的前置题目，先 flush 前题）
      if (PASSAGE_HEADER_RE.test(line)) {
        const isMaterialContinue = /^材料[二三四]/.test(line) && activePassage && inPassageBody;
        if (isMaterialContinue) {
          activePassage.content += `\n${line}`;
          if (!activePassage.printedPages.includes(printedPage)) activePassage.printedPages.push(printedPage);
          continue;
        }
        flushQuestion();
        psgSeq++;
        const genre = /文言文/.test(line)
          ? '文言文'
          : /诗歌|古诗/.test(line)
            ? '古代诗歌'
            : /Passage|Text|阅读理解/i.test(line)
              ? '英语阅读'
              : '现代文阅读';
        activePassage = {
          id: `psg-${printedPage}-${psgSeq}`,
          title: line.slice(0, 36),
          printedPages: [printedPage],
          genre,
          content: line,
        };
        passages.push(activePassage);
        inPassageBody = true;
        continue;
      }

      // 2. 检测大题号（自动排除内部小问 (1)(2) 与选项 A. B.）
      const qMatch = !SUB_Q_RE.test(line) ? line.match(MAIN_Q_RE) : null;
      if (qMatch) {
        const numToken = (qMatch[1] || qMatch[2] || qMatch[3] || '').replace(/\s+/g, '');
        const rest = (qMatch[4] || '').trim();
        // 避免把“1. 引言”一类极短小标题或年份误切
        const isPureSmallNum = /^\d+$/.test(numToken) && Number(numToken) > 120;
        if (!isPureSmallNum && (rest.length >= 2 || lines.length > 1)) {
          flushQuestion();
          inPassageBody = false;
          activeQ = {
            pdfPage: pg.pdfPage,
            printedPage,
            questionNum: numToken,
            passageId: activePassage ? activePassage.id : null,
            genre: activePassage ? activePassage.genre : '',
            lines: [line],
          };
          continue;
        }
      }

      // 3. 归并到当前题目（含 (1)(2) 小问、选项、跨页续段）或当前跨页阅读原文
      if (activeQ) {
        activeQ.lines.push(line);
      } else if (activePassage && inPassageBody) {
        activePassage.content += `\n${line}`;
        if (!activePassage.printedPages.includes(printedPage)) {
          activePassage.printedPages.push(printedPage);
        }
      } else if (line.length >= 60) {
        // 无引导语但出现长段正文，自动建为原文块
        psgSeq++;
        activePassage = {
          id: `psg-${printedPage}-${psgSeq}`,
          title: `阅读原文（第${printedPage}页起）`,
          printedPages: [printedPage],
          genre: subject === 'english' ? '英语阅读' : '现代文阅读',
          content: line,
        };
        passages.push(activePassage);
        inPassageBody = true;
      }
    }
  }

  flushQuestion();
  return { passages, questions };
}

/**
 * 重新按最新页码校准参数刷新所有题目与原文的 printedPage
 */
export function recalibratePrintedPages(passages, questions, calOpts) {
  const updatedQuestions = questions.map((q) => ({
    ...q,
    location: {
      ...q.location,
      printedPage: resolvePrintedPage(q.pdfPage || 1, calOpts),
    },
  }));
  return { passages, questions: updatedQuestions };
}

/* ==================== 文科 <=300 字轻量化指纹 Prompt 与解析 ==================== */
export function buildLiberalFingerprintPrompt({ bookName = '', subject = 'chinese', passages = [], questions = [] } = {}) {
  const subjLabel = subject === 'english' ? '高中英语' : '高中语文';
  const psgMap = new Map(passages.map((p) => [p.id, p]));
  const psgText = passages
    .map((p) => `【原文ID: ${p.id} | 印刷第${(p.printedPages || []).join('-')}页 | ${p.title}】\n${String(p.content || '').slice(0, 1200)}`)
    .join('\n\n');

  const qText = questions
    .map((q) => {
      const pid = q.location?.passageId;
      const pRef = pid && psgMap.has(pid) ? ` | 关联原文: ${pid}` : '';
      return `【题ID: ${q.id} | 印刷第${q.location.printedPage}页 第${q.location.questionNum}题${pRef}】\n${q.stem}`;
    })
    .join('\n\n');

  return `你是${subjLabel}教研专家。请为下面从教辅《${bookName}》提取的每道题目生成**轻量化指纹（每题指纹总字数严格 <= 300 字）**，严禁长篇抄写原文或冗长解析。

【硬性要求】
1. title：8–15 字精炼题目标题。
2. examOrigin：若题干有括号真题/模考出处则精准提取，否则填 "教辅原题"。
3. difficulty：1–5 整数难度。
4. fingerprint（四项总字数严格 <= 300 字）：
   - genre：体裁（如：论述类文本 / 文学类散文 / 文言文传记 / 英语说明文 / 完形填空）
   - abilityTags：1–3 个考查题型/能力点标签（如：["论证思路分析", "文意转述判断"]）
   - pitfalls：1–3 个命题设错陷阱（如：["偷换概念", "强加因果", "无中生有", "熟词生义"]）
   - corePoint：30–60 字直击考点与原文定位依据。

请只返回合法 JSON（格式为 {"items":[...]}）：
{
  "items": [
    {
      "id": "题ID（必须原样匹配）",
      "title": "8-15字标题",
      "examOrigin": "2024·新课标Ⅰ卷 或 教辅原题",
      "difficulty": 3,
      "fingerprint": {
        "genre": "体裁",
        "abilityTags": ["能力点1", "能力点2"],
        "pitfalls": ["陷阱1", "陷阱2"],
        "corePoint": "30-60字考点与原文依据概括"
      }
    }
  ]
}

${psgText ? `=== 关联阅读原文 ===\n${psgText}\n\n` : ''}=== 待拆解题目列表 ===\n${qText}`;
}

export function parseLiberalFingerprintsJSON(raw) {
  try {
    let s = String(raw || '').trim();
    const m = s.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
    if (m && m[1]) s = m[1].trim();
    const objStart = s.indexOf('{');
    const arrStart = s.indexOf('[');
    const start = objStart === -1 ? arrStart : arrStart === -1 ? objStart : Math.min(objStart, arrStart);
    if (start !== -1) s = s.slice(start);
    const parsed = JSON.parse(s);
    const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
    if (!items.length) return { ok: false, error: '未在 JSON 中找到有效的 items 数组' };
    return { ok: true, items };
  } catch (err) {
    return { ok: false, error: `指纹 JSON 解析失败：${err.message}` };
  }
}

export function applyFingerprintsToQuestions(questions, fpItems = []) {
  const byId = new Map(fpItems.filter((x) => x?.id).map((x) => [String(x.id), x]));
  return questions.map((q, idx) => {
    const hit = byId.get(String(q.id)) || fpItems[idx];
    if (!hit) return q;
    const rawFp = hit.fingerprint || hit;
    const nextFp = {
      ...q.fingerprint,
      genre: String(rawFp.genre || q.fingerprint.genre || '').trim(),
      abilityTags: Array.isArray(rawFp.abilityTags) ? rawFp.abilityTags.map((x) => String(x).trim()).filter(Boolean) : q.fingerprint.abilityTags,
      pitfalls: Array.isArray(rawFp.pitfalls) ? rawFp.pitfalls.map((x) => String(x).trim()).filter(Boolean) : q.fingerprint.pitfalls,
      corePoint: String(rawFp.corePoint || q.fingerprint.corePoint || '').trim(),
    };
    nextFp.charCount = calcFingerprintChars(nextFp);
    return {
      ...q,
      title: String(hit.title || q.title || '').trim(),
      examOrigin: String(hit.examOrigin || q.examOrigin || '教辅原题').trim(),
      meta: {
        ...q.meta,
        difficulty: Math.max(1, Math.min(5, Number(hit.difficulty || q.meta.difficulty || 3))),
      },
      fingerprint: nextFp,
    };
  });
}

/* ==================== 理科（物理 / 数学）深度指纹 Prompt ==================== */

/**
 * 生成理科（物理 / 数学）深度指纹拆解 Prompt。
 *
 * 【为什么需要它】
 * 仓库里原本只有服务语文 / 英语的 `buildLiberalFingerprintPrompt()`；
 * `assets/bank/full_md_books.json` 中 687 条理科指纹是随数据文件预置的，
 * 其生成规则（是否强制去壳、是否限制字数）**无法从代码复核**。
 * 本函数把该规则补齐进仓库，使后续新拆解的理化 / 数学题与现有 687 条同构。
 *
 * 【同构约束】输出字段必须与 687 条现有指纹一一对应：
 *   leadModel / supportModels / subPattern / tools / pitfalls / triggerSignals /
 *   crossCuts / difficulty(1–5) / skeleton
 * 并补齐现有 687 条**缺失**的两个字段：examOrigin（真题 / 模考出处）与 knowledgePoints（知识点）。
 *
 * 【去壳化铁律】skeleton 必须剥除人名与生活场景外壳，只保留物理 / 数学结构本身。
 *   例：「小明站在倾角 α 的斜面上推箱子」→ 「倾角 α 斜面物块受沿斜面向上的力 F 静止，
 *   求静摩擦方向与大小范围」。
 *
 * 【字数校验】整条指纹（STEM_FINGERPRINT_FIELDS 全部字段之和，去空白）
 *   严格 <= MAX_FINGERPRINT_CHARS（300 字），由 `validateStemFingerprint()` 复核。
 *
 * @param {{bookName?: string, subject?: string, questions?: Array}} [opts]
 * @returns {string}
 */
export function buildStemFingerprintPrompt({ bookName = '', subject = 'physics', questions = [] } = {}) {
  const subjLabel = subject === 'math' ? '高中数学' : '高中物理';
  const qText = (Array.isArray(questions) ? questions : [])
    .map((q) => {
      const page = q.location?.printedPage ?? q.printedPage ?? '?';
      const num = q.location?.questionNum ?? q.questionNum ?? '?';
      return `【题ID: ${q.id} | 印刷第${page}页 第${num}题】\n${q.stem || ''}`;
    })
    .join('\n\n');

  return `你是${subjLabel}教研专家。请为下面从教辅《${bookName}》提取的每道题目生成**深度基因指纹**，
字段结构必须与既有题库完全同构，且**整条指纹总字数严格 <= ${MAX_FINGERPRINT_CHARS} 字**（去空白后计），
严禁长篇抄写原文或冗长解析。

【字段定义（缺一不可）】
1. leadModel：主角模型（受控词表，如「斜面滑块」「导轨棒与线框」「导数-切线与公切线」）。必填。
2. supportModels：配角 / 接口模型数组，无则填 []。
3. subPattern：本题在主角模型下的**子模式**（如「静摩擦多解」「极值点偏移」）。
   注意：必须是解题子模式，**严禁填章节名**（如「第五章 万有引力定律」是错误示例）。
4. tools：具体可执行的方法/方程动作数组（如 ["沿斜面建正交轴判静摩擦临界方向", "分段对物块列动能定理求临界速度"] 或数学 ["同构构造单调函数", "点差法消参求斜率积"]），至少 1 个；**严禁只写「牛顿定律」「能量守恒」「受力分析」「导数」等泛泛的章节大词**。
5. pitfalls：命题设错陷阱数组（如 ["漏F=mgsinα静摩擦为零"]），至少 1 个，写具体错因而非泛泛而谈，用大白话点出本题特有的临界/定义域/矢量方向陷阱。
6. triggerSignals：看到哪个信号词就该调用本模型（如 ["力F沿斜面向上", "静止"]），用大白话写清破题第一刀的具体动作，严禁堆砌学术缩写词。
7. crossCuts：横切面标签数组（如 ["范围讨论", "图依赖high"]），无则填 []。
8. difficulty：1–5 整数难度。
9. skeleton：**去壳骨架**，必填，见下方铁律。
10. examOrigin：真题 / 模考出处。若题干括号内有出处则精准提取，否则填 "教辅原题"。
11. knowledgePoints：知识点数组（如 ["共点力平衡", "静摩擦力取值范围"]），至少 1 个。

【去壳化铁律（最重要）】
skeleton 必须**剥除人名与生活场景外壳**，只保留物理 / 数学结构本身：
- 删除：小明 / 小红 / 某同学 / 某工厂 / 快递员 / 玩具车 等人名与生活化主体；
- 删除：故事背景、现实情境、实验器材品牌等非结构性描述；
- 保留：对象、状态、几何关系、已知量、设问；
- 长度控制在 20–60 字。
- 措辞必须用**高中一线教学的平实大白话**：写清具体物理过程或代数变形动作（如「把 cos(1/k) 放大成 1−1/(2k²) 再相加」），严禁生造「尾和上界估值」「下界放缩」「逐项累加」等晦涩的大学学术缩写词或名词堆砌。
正确示例：「倾角α斜面物块受向上力F静止，求静摩擦方向与大小范围」
错误示例：「小明在超市推着装满货物的购物车沿斜坡向上走，求摩擦力」（未去壳）
错误示例：「<!--第136页-->」（这是页码注释，不是骨架）

【字数铁律】
leadModel + supportModels + subPattern + tools + pitfalls + triggerSignals +
crossCuts + knowledgePoints + skeleton + examOrigin 全部字段去空白后合计 <= ${MAX_FINGERPRINT_CHARS} 字。
超限时优先压缩 skeleton 与 pitfalls 的措辞，**不得删除任何字段**。

请只返回合法 JSON（格式为 {"items":[...]}）：
{
  "items": [
    {
      "id": "题ID（必须原样匹配）",
      "title": "8-15字标题",
      "examOrigin": "2024·新课标Ⅰ卷 或 教辅原题",
      "difficulty": 3,
      "fingerprint": {
        "subject": "${subject}",
        "leadModel": "主角模型",
        "supportModels": ["配角模型"],
        "subPattern": "子模式",
        "tools": ["核心方法"],
        "pitfalls": ["具体坑点"],
        "triggerSignals": ["触发信号"],
        "crossCuts": ["横切面标签"],
        "knowledgePoints": ["知识点"],
        "skeleton": "去壳骨架"
      }
    }
  ]
}

=== 待拆解题目列表 ===
${qText}`;
}

/**
 * 解析理科指纹 JSON（复用文科解析器的容错逻辑）。
 * @param {string} raw
 * @returns {{ok: boolean, items?: Array, error?: string}}
 */
export function parseStemFingerprintsJSON(raw) {
  return parseLiberalFingerprintsJSON(raw);
}

/**
 * 把理科指纹写回题目列表，并为每条补上 charCount。
 * @param {Array<object>} questions
 * @param {Array<object>} fpItems
 * @returns {Array<object>}
 */
export function applyStemFingerprintsToQuestions(questions, fpItems = []) {
  const byId = new Map((Array.isArray(fpItems) ? fpItems : []).filter((x) => x?.id).map((x) => [String(x.id), x]));
  const list = Array.isArray(questions) ? questions : [];
  return list.map((q, idx) => {
    const hit = byId.get(String(q.id)) || (Array.isArray(fpItems) ? fpItems[idx] : null);
    if (!hit) return q;
    const raw = hit.fingerprint || {};
    const nextFp = {
      ...(q.fingerprint || {}),
      subject: String(raw.subject || q.fingerprint?.subject || q.meta?.subject || '').trim(),
      leadModel: String(raw.leadModel || '').trim(),
      supportModels: Array.isArray(raw.supportModels) ? raw.supportModels.map((x) => String(x).trim()).filter(Boolean) : [],
      subPattern: String(raw.subPattern || '').trim(),
      tools: Array.isArray(raw.tools) ? raw.tools.map((x) => String(x).trim()).filter(Boolean) : [],
      pitfalls: Array.isArray(raw.pitfalls) ? raw.pitfalls.map((x) => String(x).trim()).filter(Boolean) : [],
      triggerSignals: Array.isArray(raw.triggerSignals) ? raw.triggerSignals.map((x) => String(x).trim()).filter(Boolean) : [],
      crossCuts: Array.isArray(raw.crossCuts) ? raw.crossCuts.map((x) => String(x).trim()).filter(Boolean) : [],
      knowledgePoints: Array.isArray(raw.knowledgePoints) ? raw.knowledgePoints.map((x) => String(x).trim()).filter(Boolean) : [],
      skeleton: String(raw.skeleton || '').trim(),
      examOrigin: String(hit.examOrigin || raw.examOrigin || q.examOrigin || '教辅原题').trim(),
      difficulty: Math.max(1, Math.min(5, Number(hit.difficulty || raw.difficulty || q.meta?.difficulty || 3))),
    };
    nextFp.charCount = calcFingerprintChars(nextFp);
    return {
      ...q,
      title: String(hit.title || q.title || '').trim(),
      examOrigin: nextFp.examOrigin,
      meta: { ...q.meta, difficulty: nextFp.difficulty },
      fingerprint: nextFp,
    };
  });
}

/* ==================== IndexedDB 持久化 ==================== */
export async function saveBookPackageWithQuestions(pkg, questions) {
  const now = Date.now();
  const cleanPkg = { ...pkg, syncStatus: 'local_only', updatedAt: now };
  await db.put('bookPackages', cleanPkg);
  for (const q of questions) {
    const cleanQ = {
      ...q,
      bookId: cleanPkg.id,
      location: { ...q.location, bookName: cleanPkg.bookName },
      fingerprint: {
        ...q.fingerprint,
        charCount: calcFingerprintChars(q.fingerprint),
      },
      syncStatus: 'local_only',
    };
    await db.put('bookQuestions', cleanQ);
  }
  return { pkg: cleanPkg, savedCount: questions.length };
}

export async function getAllBookPackages() {
  const [pkgs, qs] = await Promise.all([
    db.getAll('bookPackages').catch(() => []),
    db.getAll('bookQuestions').catch(() => []),
  ]);
  pkgs.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
  const countMap = new Map();
  for (const q of qs) {
    countMap.set(q.bookId, (countMap.get(q.bookId) || 0) + 1);
  }
  return pkgs.map((p) => ({ ...p, questionCount: countMap.get(p.id) || 0 }));
}

export async function getQuestionsByBook(bookId) {
  const all = await db.getAll('bookQuestions').catch(() => []);
  return all
    .filter((q) => q.bookId === bookId)
    .sort((a, b) => (a.location?.printedPage || 0) - (b.location?.printedPage || 0) || String(a.location?.questionNum || '').localeCompare(String(b.location?.questionNum || ''), 'zh-Hans-CN', { numeric: true }));
}

/**
 * 【显式删除】仅在用户点击删除并通过二次确认后调用：写墓碑 + 本地移除
 */
export async function deleteBookPackage(bookId, { confirmed = false } = {}) {
  if (!confirmed) {
    throw new Error('删除题库包必须经过用户二次确认（confirmed: true）');
  }
  const qs = await getQuestionsByBook(bookId);
  await db.addTombstone('bookPackages', bookId);
  for (const q of qs) {
    await db.addTombstone('bookQuestions', q.id);
    await db.hardDelete('bookQuestions', q.id);
  }
  await db.hardDelete('bookPackages', bookId);
}

/* ==================== 内置零配置验收 Mock（语文跨页阅读 2 页试跑） ==================== */
export function createMockChineseCrossPageBundle() {
  const bookName = '《五年高考三年模拟·语文》2026版';
  const basePdfPage = 5;
  const basePrintedPage = 1;
  // 印刷 44–45 页为跨页阅读原文（对应 PDF 48–49 页），印刷 46 页（PDF 50 页）为紧跟的 1–3 题
  const mockPages = [
    {
      pdfPage: 48,
      footerLines: ['44'],
      detectedPrintedPage: 44,
      bodyLines: [
        '现代文阅读Ⅰ（本题共3小题）阅读下面的文字，完成1～3题。',
        '材料一：数字技术正在以前所未有的深度介入人文研究与日常阅读。有人担忧算法的“精准投喂”会消解深度思考，然而技术本身只是工具，真正决定阅读质量的是主体是否保有批判性追问的自觉。',
        '历史地看，从竹简到雕版印刷，每一次媒介迭代都曾伴随“浅薄化”的焦虑；但印刷术并未消灭经典，反而通过降低获取门槛促成了更广泛的公共讨论。',
      ],
    },
    {
      pdfPage: 49,
      footerLines: ['45'],
      detectedPrintedPage: 45,
      bodyLines: [
        '材料二：与传统纸媒相比，超文本阅读允许读者在多源文献间即时跳转，这种横向联结有利于跨学科发现，却也容易因注意力碎片化而打断严密的逻辑推演。',
        '因此，当代阅读素养的核心并非排斥数字工具，而是在“快速检索”与“慢速精读”之间建立可切换的节奏感：资料搜集靠算法提效，价值判断与论证推敲仍须回归纸笔慢读。',
      ],
    },
    {
      pdfPage: 50,
      footerLines: ['46'],
      detectedPrintedPage: 46,
      bodyLines: [
        '1.（2024·新课标Ⅰ卷）下列对材料相关内容的理解和分析，不正确的一项是（ ）',
        'A. 历史上媒介形态变革往往伴随对阅读浅薄化的担忧，但这并不意味着经典必然消亡。',
        'B. 算法的精准投喂直接导致了当代人深度思考能力的全面退化，这是技术工具化的必然结果。',
        'C. 超文本阅读的即时跳转特性在促进跨学科发现的同时，也可能干扰严密的逻辑推演。',
        'D. 当代阅读素养强调根据任务目标在“快速检索”与“慢速精读”之间合理切换。',
        '2. 根据材料一和材料二，下列说法正确的一项是（ ）',
        'A. 只要降低经典的获取门槛，就必然能形成高质量的公共讨论。',
        'B. 纸笔慢读在资料检索效率上明显优于数字工具，因此应完全回归纸质阅读。',
        'C. 面对算法推荐，读者的批判性追问自觉是决定阅读质量的关键因素。',
        'D. 超文本阅读会彻底割裂逻辑推演，无法用于人文学科研究。',
        '3.（2025·海淀一模）两则材料在论证“技术与阅读关系”时侧重点有何不同？请结合文本简要分析。',
        '(1) 概括材料一的核心立场与论证视角；',
        '(2) 指出材料二提出的解决路径。',
      ],
    },
  ];

  const pkg = createBookPackage({
    bookName,
    subject: 'chinese',
    sourceChannel: 'mock',
    basePdfPage,
    basePrintedPage,
    pageAnchors: [{ pdfPage: 5, printedPage: 1, note: '正文起始校准' }],
    totalPdfPages: 240,
    parsedRange: { startPdfPage: 48, endPdfPage: 50 },
  });

  const { passages, questions } = segmentLiberalPages(mockPages, {
    bookId: pkg.id,
    bookName,
    subject: 'chinese',
    basePdfPage,
    basePrintedPage,
    pageAnchors: pkg.pageAnchors,
  });

  // 预填 <=300 字轻量化指纹，便于零配置一键体验校对台与字数校验
  const mockFps = [
    {
      title: '第1题·媒介变革与文意转述辨析',
      examOrigin: '2024·新课标Ⅰ卷',
      difficulty: 3,
      fingerprint: {
        genre: '论述类文本',
        abilityTags: ['文意转述判断', '因果关系核对'],
        pitfalls: ['强加因果', '绝对化表述'],
        corePoint: '锚定材料一“技术只是工具、主体自觉决定质量”，B项将担忧夸大为“必然导致全面退化”，属强加因果与绝对化。',
      },
    },
    {
      title: '第2题·两则材料观点综合推断',
      examOrigin: '教辅原题',
      difficulty: 3,
      fingerprint: {
        genre: '论述类文本',
        abilityTags: ['跨材料综合推断', '条件关系辨析'],
        pitfalls: ['混淆充分必要条件', '曲解文意'],
        corePoint: 'A项把“促成”改为“只要…就必然”，B项与材料二“并非排斥数字工具”相悖，C项精准对应材料一核心句。',
      },
    },
    {
      title: '第3题·双材料论证侧重点对比分析',
      examOrigin: '2025·海淀一模',
      difficulty: 4,
      fingerprint: {
        genre: '论述类文本',
        abilityTags: ['论证视角比较', '分条概括提炼'],
        pitfalls: ['遗漏材料二对策', '只抄例子不提观点'],
        corePoint: '材料一从历史媒介演进反驳技术决定论；材料二从超文本利弊切入，落脚到“快检索+慢精读”的切换方法论。',
      },
    },
  ];

  const enriched = applyFingerprintsToQuestions(questions, mockFps);
  pkg.passages = passages;
  return { pkg, passages, questions: enriched, rawPages: mockPages };
}
