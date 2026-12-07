/**
 * 极简「文档压缩成 Markdown 书」与「按页码/题号调取」核心引擎
 * - 选文件自动识别 .pdf / MinerU .zip / .md / .txt，一键压缩为保留印刷页码与题号的纯文本 Markdown
 * - 存于本地 IndexedDB（bojian-workbooks / bookPackages），支持下载 .md 存云端
 * - 内置《高考文言文精选（3篇示范书）》（第12 / 15 / 18页），零配置即可直接按页调取体验
 */
import { db } from './db.js';
import { listZipEntries, extractZipEntryText } from './zip.js';
import { openPdf, inspectPdfDensity, extractPdfPagesWithLayout } from './pdf.js';
import { detectPrintedPageFromFooter, resolvePrintedPage } from './workbook.js';
import { normalizeProblem, defaultDomainForSubject } from './schema.js';

const MAIN_Q_LINE_RE = /^(?:第\s*(\d{1,3})\s*题|例\s*(\d{1,3})|(\d{3})(?:\s+|(?=[如有一两三四五六七八九十在把将用从]))|(\d{1,3})\s*[.、．:：])/;
const SUB_Q_LINE_RE = /^(?:[（(]\s*\d+\s*[)）]|[①②③④⑤⑥⑦⑧]|[A-D]\s*[.、．])/;

function extractQuestionNumsFromLines(lines = []) {
  const nums = [];
  const seen = new Set();
  for (const ln of lines) {
    const s = String(ln || '').trim();
    if (!s || SUB_Q_LINE_RE.test(s)) continue;
      const m = s.match(MAIN_Q_LINE_RE);
      if (m) {
        const n = String(m[1] || m[2] || m[3] || m[4] || '').trim();
      if (n && Number(n) <= 120 && !seen.has(n)) {
        seen.add(n);
        nums.push(n);
      }
    }
  }
  return nums;
}

function guessPageTitle(lines = [], printedPage = 1) {
  for (const ln of lines.slice(0, 6)) {
    const s = String(ln || '').replace(/^#+\s*/, '').trim();
    if (s.length >= 4 && s.length <= 36 && !SUB_Q_LINE_RE.test(s)) {
      return s;
    }
  }
  return `第 ${printedPage} 页`;
}

export function buildFullMarkdown(bookName, pages = []) {
  const header = `# ${bookName}\n\n`;
  const body = pages
    .map((p) => {
      const qHint = p.questions?.length ? `（题号：${p.questions.join('、')}）` : '';
      return `<!-- 第${p.printedPage}页 -->\n## 第 ${p.printedPage} 页${qHint}\n\n${p.bodyText.trim()}`;
    })
    .join('\n\n---\n\n');
  return header + body + '\n';
}

export function formatBytes(n = 0) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 自动识别文件类型（.pdf / MinerU .zip / .md / .txt），一键压缩成保留页码和题号的 Markdown 书
 */
export async function convertFileToMarkdownBook(
  file,
  { subject = 'chinese', baseDocPage = 1, basePrintedPage = 1, onProgress = null } = {}
) {
  const name = String(file?.name || '未命名教辅');
  const lower = name.toLowerCase();
  const bookName = name.replace(/\.[^.]+$/, '');
  const originalSize = file?.size || 0;
  let sourceType = 'markdown';
  let rawPages = [];

  if (lower.endsWith('.zip')) {
    sourceType = 'mineru_zip';
    onProgress?.('正在解压 MinerU .zip 并提取文字与页码…');
    const zipCtx = await listZipEntries(file);
    const contentEntry = zipCtx.entries.find((e) => /(?:^|\/)[^/]*content_list\.json$/i.test(e.name));
    const middleEntry = zipCtx.entries.find((e) => /(?:^|\/)[^/]*middle\.json$/i.test(e.name));
    const mdEntry = zipCtx.entries.find((e) => /\.md$/i.test(e.name));
    if (!contentEntry && !middleEntry && !mdEntry) {
      throw new Error('ZIP 包内未找到 content_list.json / middle.json / .md 文件');
    }

    const pageMap = new Map();
    const ensure = (pNo) => {
      if (!pageMap.has(pNo)) pageMap.set(pNo, { docPage: pNo, bodyLines: [], footerLines: [], detectedPrintedPage: null });
      return pageMap.get(pNo);
    };

    if (middleEntry) {
      try {
        const mid = JSON.parse(await extractZipEntryText(zipCtx, middleEntry));
        const pdfInfo = Array.isArray(mid?.pdf_info) ? mid.pdf_info : [];
        pdfInfo.forEach((pObj, idx) => {
          const pNo = (Number.isFinite(Number(pObj?.page_idx)) ? Number(pObj.page_idx) : idx) + 1;
          const rec = ensure(pNo);
          for (const blk of pObj?.discarded_blocks || []) {
            for (const ln of blk?.lines || []) {
              const txt = (ln?.spans || []).map((sp) => sp.content || '').join('').trim();
              if (txt) rec.footerLines.push(txt);
            }
          }
          rec.detectedPrintedPage = detectPrintedPageFromFooter(rec.footerLines);
        });
      } catch { /* ignore */ }
    }

    if (contentEntry) {
      const arr = JSON.parse(await extractZipEntryText(zipCtx, contentEntry));
      for (const item of Array.isArray(arr) ? arr : []) {
        const pNo = (Number(item?.page_idx) || 0) + 1;
        const rec = ensure(pNo);
        if (item?.type === 'text' && item.text) rec.bodyLines.push(String(item.text).trim());
        else if (item?.type === 'discarded' && item.text) {
          rec.footerLines.push(String(item.text).trim());
          if (!rec.detectedPrintedPage) rec.detectedPrintedPage = detectPrintedPageFromFooter(rec.footerLines);
        }
      }
      rawPages = Array.from(pageMap.values()).sort((a, b) => a.docPage - b.docPage);
    } else if (mdEntry) {
      const mdText = await extractZipEntryText(zipCtx, mdEntry);
      rawPages = splitTextIntoDocPages(mdText);
    }
  } else if (lower.endsWith('.pdf')) {
    sourceType = 'pdf';
    onProgress?.('正在用 PDF.js 抽检文字层密度…');
    const doc = await openPdf(file);
    try {
      const density = await inspectPdfDensity(doc, 3);
      if (!density.isNativeText) {
        throw new Error(`抽检 ${density.sampledPages.length} 页平均仅 ${density.avgChars} 字，属于扫描图片版 PDF。请先用 MinerU 转成 .zip 或 .md 后再传这里。`);
      }
      const total = doc.numPages;
      onProgress?.(`检测到原生文字层 PDF（共 ${total} 页），正在逐页提取并压缩为 Markdown…`);
      const extracted = await extractPdfPagesWithLayout(doc, 1, total);
      rawPages = extracted.map((p) => ({
        docPage: p.pdfPage,
        bodyLines: p.bodyLines,
        footerLines: p.footerLines,
        detectedPrintedPage: detectPrintedPageFromFooter(p.footerLines),
      }));
    } finally {
      doc.destroy?.();
    }
  } else {
    sourceType = 'markdown';
    onProgress?.('正在读取 Markdown / TXT 并识别页码与题号…');
    const text = await file.text();
    rawPages = splitTextIntoDocPages(text);
  }

  if (!rawPages.length) {
    throw new Error('文档中没有提取到有效文字内容');
  }

  // 若页脚识别出印刷页码且用户未手动改偏移，自动采用页脚基准
  let effBaseDoc = Number(baseDocPage) || 1;
  let effBasePrint = Number(basePrintedPage) || 1;
  const firstDet = rawPages.find((p) => Number.isFinite(p.detectedPrintedPage));
  if (firstDet && effBaseDoc === 1 && effBasePrint === 1) {
    effBaseDoc = firstDet.docPage;
    effBasePrint = firstDet.detectedPrintedPage;
  }

  const pages = rawPages
    .filter((p) => (p.bodyLines || []).length > 0)
    .map((p) => {
      const printedPage = p.detectedPrintedPage ?? resolvePrintedPage(p.docPage, { basePdfPage: effBaseDoc, basePrintedPage: effBasePrint });
      const bodyText = p.bodyLines.join('\n').trim();
      return {
        docPage: p.docPage,
        printedPage,
        title: guessPageTitle(p.bodyLines, printedPage),
        questions: extractQuestionNumsFromLines(p.bodyLines),
        bodyText,
      };
    });

  const fullMarkdown = buildFullMarkdown(bookName, pages);
  const markdownSize = new Blob([fullMarkdown]).size;
  const now = Date.now();

  return {
    id: `mdbook-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    kind: 'md_book',
    bookName,
    subject,
    sourceType,
    originalSize,
    markdownSize,
    baseDocPage: effBaseDoc,
    basePrintedPage: effBasePrint,
    pageCount: pages.length,
    pages,
    fullMarkdown,
    syncStatus: 'local_only',
    createdAt: now,
    updatedAt: now,
  };
}

function splitTextIntoDocPages(text) {
  const raw = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!raw) return [];
  const re = /\n?(?:^|\n)(?:<!--\s*(?:第|page\s*:?)\s*(\d+)\s*(?:页)?\s*-->|[-=]{3,}\s*(?:Page|第)\s*(\d+)\s*(?:页)?\s*[-=]{3,}|##\s*第\s*(\d+)\s*页[^\n]*|\f)\s*\n?/gi;
  const out = [];
  let lastIdx = 0;
  let currentHint = null;
  let m;
  while ((m = re.exec(raw)) !== null) {
    const chunk = raw.slice(lastIdx, m.index).trim();
    if (chunk) {
      out.push({
        docPage: out.length + 1,
        bodyLines: chunk.split('\n').map((l) => l.trim()).filter(Boolean),
        footerLines: currentHint ? [String(currentHint)] : [],
        detectedPrintedPage: currentHint,
      });
    }
    const num = Number(m[1] || m[2] || m[3]);
    currentHint = Number.isFinite(num) && num > 0 ? num : null;
    lastIdx = re.lastIndex;
  }
  const tail = raw.slice(lastIdx).trim();
  if (tail) {
    out.push({
      docPage: out.length + 1,
      bodyLines: tail.split('\n').map((l) => l.trim()).filter(Boolean),
      footerLines: currentHint ? [String(currentHint)] : [],
      detectedPrintedPage: currentHint,
    });
  }
  return out;
}

export function recalibrateMdBookPages(book, baseDocPage, basePrintedPage) {
  const bd = Number(baseDocPage) || 1;
  const bp = Number(basePrintedPage) || 1;
  const pages = (book.pages || []).map((p) => ({
    ...p,
    printedPage: resolvePrintedPage(p.docPage, { basePdfPage: bd, basePrintedPage: bp }),
  }));
  const fullMarkdown = buildFullMarkdown(book.bookName, pages);
  return {
    ...book,
    baseDocPage: bd,
    basePrintedPage: bp,
    pages,
    fullMarkdown,
    markdownSize: new Blob([fullMarkdown]).size,
  };
}

/**
 * 按「页码（如 12 或 12-13）」+「可选题号（如 2）」精准提取对应 Markdown 片段（自动保留同页/前页原文）
 */
export function queryMdBookSlice(book, { pageExpr = '', questionNum = '' } = {}) {
  const pages = Array.isArray(book?.pages) ? book.pages : [];
  if (!pages.length) return { ok: false, error: '该书暂无页面内容' };

  const expr = String(pageExpr || '').trim();
  let matchedPages = [];
  if (!expr) {
    matchedPages = [pages[0]];
  } else {
    const rangeM = expr.match(/^(\d+)\s*[-~—至]\s*(\d+)$/);
    if (rangeM) {
      const a = Number(rangeM[1]);
      const b = Number(rangeM[2]);
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      matchedPages = pages.filter((p) => p.printedPage >= lo && p.printedPage <= hi);
    } else if (/^\d+$/.test(expr)) {
      const target = Number(expr);
      matchedPages = pages.filter((p) => p.printedPage === target);
    } else {
      // 按标题关键词模糊匹配
      matchedPages = pages.filter((p) => (p.title || '').includes(expr) || (p.bodyText || '').includes(expr));
    }
  }

  if (!matchedPages.length) {
    return { ok: false, error: `书架《${book.bookName}》中未找到「第 ${expr} 页」，可选页码：${pages.map((p) => p.printedPage).join('、')}` };
  }

  const qNum = String(questionNum || '').trim();
  const pageLabels = matchedPages.map((p) => p.printedPage);
  const fullSlice = matchedPages.map((p) => `<!-- 第${p.printedPage}页 -->\n${p.bodyText}`).join('\n\n');

  let extractedText = fullSlice;
  if (qNum) {
    // 保留原文（题号出现前的所有文字）+ 指定题号对应的整道题
    const lines = fullSlice.split('\n');
    const passageLines = [];
    const targetQLines = [];
    let seenAnyQ = false;
    let inTargetQ = false;

    for (const ln of lines) {
      const s = ln.trim();
      const isMainQ = !SUB_Q_LINE_RE.test(s) && MAIN_Q_LINE_RE.test(s);
      if (isMainQ) {
        seenAnyQ = true;
        const m = s.match(MAIN_Q_LINE_RE);
        const curNum = String(m[1] || m[2] || m[3] || m[4] || '').trim();
        inTargetQ = curNum === qNum || (Number.isFinite(Number(curNum)) && Number.isFinite(Number(qNum)) && Number(curNum) === Number(qNum));
        if (inTargetQ) targetQLines.push(ln);
      } else if (!seenAnyQ) {
        passageLines.push(ln);
      } else if (inTargetQ) {
        targetQLines.push(ln);
      }
    }

    if (targetQLines.length) {
      extractedText = [...passageLines, '', ...targetQLines].join('\n').trim();
    }
  }

  let presetExtraction = null;
  if (matchedPages.length === 1) {
    presetExtraction = matchedPages[0].presetExtraction || null;
  } else if (matchedPages.length > 1) {
    const presets = matchedPages.map((p) => p.presetExtraction).filter(Boolean);
    if (presets.length) {
      const span = `${pageLabels[0]}–${pageLabels[pageLabels.length - 1]}`;
      presetExtraction = {
        title: `${matchedPages.map((p) => p.title).filter(Boolean).join(' / ')}（第${span}页）`,
        source: `${book.bookName} 第${span}页`,
        summary: presets.map((pr) => pr.summary).filter(Boolean).join(' '),
        whiteZoneNote: presets[0].whiteZoneNote || '',
        points: presets.flatMap((pr) => pr.points || []),
        questionTraps: presets.flatMap((pr) => pr.questionTraps || []),
      };
    }
  }
  const qMetaMap = book?.questionMeta || {};
  const qMeta = qNum
    ? (qMetaMap[qNum] || qMetaMap[String(qNum).padStart(3, '0')] || qMetaMap[`${pageLabels[0]}:${Number(qNum)}`] || null)
    : null;
  return {
    ok: true,
    bookName: book.bookName,
    printedPages: pageLabels,
    questionNum: qNum,
    title: qMeta?.title || matchedPages[0].title,
    text: extractedText,
    presetExtraction,
    questionMeta: qMeta,
  };
}

export function getQuestionNumbersInRange(book, startPage, endPage) {
  const pages = Array.isArray(book?.pages) ? book.pages : [];
  const s = Number(startPage);
  const e = Number(endPage);
  const lo = Number.isFinite(s) && s > 0 ? s : -Infinity;
  const hi = Number.isFinite(e) && e > 0 ? Math.max(lo, e) : lo;
  const matched = pages.filter((p) => p.printedPage >= lo && p.printedPage <= hi);
  const nums = [];
  const seen = new Set();
  for (const p of matched) {
    for (const qn of p.questions || []) {
      const k = String(qn).trim();
      if (k && !seen.has(k)) {
        seen.add(k);
        nums.push(k);
      }
    }
  }
  return nums;
}

/**
 * 将从电子书按「页码 + 题号」选出的单题直接录入错题库（problems + 4 轮复习）
 */
export async function saveQuestionSliceToBank(slice, { subject = 'chinese' } = {}) {
  const rawStr = String(slice?.text || '');
  // 分离原书自带的「思路分析 / 满分解答 / 精要点评」（兼容 ### 标题与纯文本行）
  const splitMatch = rawStr.match(/(?:^|\n)\s*#{0,6}\s*(思路分析|满分解答|精要点评|【解析】|解析[:：])/);
  const stemPart = splitMatch ? rawStr.slice(0, splitMatch.index) : rawStr;
  const analysisPart = splitMatch ? rawStr.slice(splitMatch.index).trim() : '';

  const lines = stemPart.split('\n').map((l) => l.trim()).filter(Boolean);
  const options = [];
  const stemLines = [];
  for (const ln of lines) {
    if (/^<!--/.test(ln) || /^!\[/.test(ln)) continue;
    const om = ln.match(/^([A-D])[.、．]\s*(.+)$/);
    if (om) {
      options.push({ key: om[1], text: om[2].trim() });
    } else {
      stemLines.push(ln);
    }
  }
  const extractSection = (label) => {
    const re = new RegExp(`(?:^|\\n)\\s*#{0,6}\\s*${label}\\s*\\n([\\s\\S]*?)(?=\\n\\s*#{0,6}\\s*(?:思路分析|满分解答|精要点评)|\\n<!--|$)`);
    const m = analysisPart.match(re);
    return m && m[1] ? m[1].replace(/!\[[^\]]*\]\([^)]+\)/g, '').trim() : '';
  };
  const ideaSec = extractSection('思路分析');
  const solSec = extractSection('满分解答');
  const commentSec = extractSection('精要点评');
  const parsedSteps = [
    ideaSec ? { title: '思路分析', skeleton: ideaSec } : null,
    solSec ? { title: '满分解答', skeleton: solSec } : null,
    !ideaSec && !solSec && analysisPart ? { title: '原书解析', skeleton: analysisPart.slice(0, 1200) } : null,
  ].filter(Boolean);

  const isChoice = options.length >= 2;
  const pageSpan = (slice.printedPages || []).join('–');
  const cleanTitle = `${String(slice.title || '教辅题目').replace(/节选.*$/, '').trim()} · 第${slice.questionNum || '1'}题`;
  const sourceLabel = `${slice.bookName} 第${pageSpan}页 第${slice.questionNum || '1'}题`;

  const rawProb = {
    meta: {
      subject,
      type: isChoice ? 'choice' : 'calculation',
      domain: defaultDomainForSubject(subject),
      title: cleanTitle,
      source: sourceLabel,
      modules: [subject === 'english' ? '英语阅读' : subject === 'physics' ? '物理精练' : subject === 'math' ? '数学精练' : '语文精读'],
    },
    problem: {
      sentences: stemLines.map((t, i) => ({ id: `S${i + 1}`, text: t })),
      options,
      subQuestions: isChoice ? [] : [{ id: 'Q1', text: `请结合题意完成第 ${slice.questionNum || '1'} 题。` }],
      ocrText: slice.text,
    },
    ...(isChoice
      ? {
          choice: {
            answer: [],
            options: options.map((o) => ({ key: o.key, verdict: 'pending', brief: ideaSec ? ideaSec.slice(0, 120) : '已从电子书录入，可点「带入 AI 讲解」生成逐项精析' })),
            methodSummary: {
              knowledge: parsedSteps.map((s) => `${s.title}：${s.skeleton}`),
              strategy: commentSec ? [commentSec] : ['结合题意与原书解析对照核验'],
            },
          },
        }
      : {
          calculation: {
            pitfallSummary: commentSec ? [commentSec] : [],
            derivation: {
              steps: parsedSteps.length
                ? parsedSteps
                : [{ title: '原文定位与要点提炼', skeleton: '暂无内置解析，建议在设置中填写 API Key 后点「分析并加入」或使用免 API 粘贴生成精析' }],
            },
          },
        }),
  };

  const qMeta = slice?.questionMeta || null;
  const fp = qMeta?.fingerprint || null;
  const norm = normalizeProblem(rawProb);
  const data = norm.ok ? { ...norm.data, ...(fp ? { fingerprint: fp } : {}) } : rawProb;
  if (qMeta?.vectorSvg && data.problem) {
    data.problem.visual = { type: 'svg', svg: qMeta.vectorSvg };
  }
  if (fp?.leadModel && data.meta) {
    data.meta.modules = [fp.leadModel];
  }
  return db.saveProblem(data, { ocrText: slice.text });
}

export async function saveMdBook(book) {
  const clean = { ...book, kind: 'md_book', syncStatus: 'local_only', updatedAt: Date.now() };
  await db.put('bookPackages', clean);
  return clean;
}

export async function getAllMdBooks() {
  const all = await db.getAll('bookPackages').catch(() => []);
  return all
    .filter((b) => b && (b.kind === 'md_book' || Array.isArray(b.pages)))
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}

export async function deleteMdBook(bookId) {
  await db.delete('bookPackages', bookId);
}

async function cleanupLegacyPilotData() {
  for (const oldBookId of [
    'mdbook-demo-classical-3',
    'mdbook-pilot-phy-1-10',
    'mdbook-pilot-math-1-10',
    'mdbook-pilot-cn-190-200',
  ]) {
    await db.delete('bookPackages', oldBookId).catch(() => {});
  }
  try {
    if (!localStorage.getItem('siyan_pilot_cleaned_v1')) {
      const allProbs = await db.getAll('problems').catch(() => []);
      for (const p of allProbs) {
        if (
          p?.id &&
          (/^PHY-phy_jingdian_mingti-Q00[1-9]$/.test(p.id) || /^MATH-math_sxyl_daoshu-P0(?:04|05|07|08|10)-/.test(p.id))
        ) {
          await db.deleteProblem(p.id).catch(() => {});
        }
      }
      localStorage.setItem('siyan_pilot_cleaned_v1', '1');
    }
  } catch { /* ignore */ }
}

async function seedPilotMdBooks() {
  try {
    const resp = await fetch('./assets/bank/full_md_books.json', { cache: 'no-store' });
    if (!resp.ok) return;
    const books = await resp.json();
    if (!Array.isArray(books)) return;
    for (const b of books) {
      if (b && b.id) await db.put('bookPackages', b);
    }
  } catch { /* ignore */ }
}

/**
 * 清理旧试跑/示范书目，并确保 3 本 MinerU 全书电子书架就绪
 */
export async function seedDemoClassicalBook() {
  await cleanupLegacyPilotData();
  await seedPilotMdBooks();
  return null;
}
