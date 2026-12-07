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
import { saveClassicalPassage } from './classical.js';

const MAIN_Q_LINE_RE = /^(?:第\s*(\d{1,3})\s*题|例\s*(\d{1,3})|(\d{1,3})\s*[.、．])/;
const SUB_Q_LINE_RE = /^(?:[（(]\s*\d+\s*[)）]|[①②③④⑤⑥⑦⑧]|[A-D]\s*[.、．])/;

function extractQuestionNumsFromLines(lines = []) {
  const nums = [];
  const seen = new Set();
  for (const ln of lines) {
    const s = String(ln || '').trim();
    if (!s || SUB_Q_LINE_RE.test(s)) continue;
    const m = s.match(MAIN_Q_LINE_RE);
    if (m) {
      const n = String(m[1] || m[2] || m[3] || '').trim();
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
        const curNum = String(m[1] || m[2] || m[3] || '').trim();
        inTargetQ = curNum === qNum;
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
  return {
    ok: true,
    bookName: book.bookName,
    printedPages: pageLabels,
    questionNum: qNum,
    title: matchedPages[0].title,
    text: extractedText,
    presetExtraction,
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
  const lines = String(slice?.text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const options = [];
  const stemLines = [];
  for (const ln of lines) {
    if (/^<!--/.test(ln)) continue;
    const om = ln.match(/^([A-D])[.、．]\s*(.+)$/);
    if (om) {
      options.push({ key: om[1], text: om[2].trim() });
    } else {
      stemLines.push(ln);
    }
  }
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
      modules: [subject === 'english' ? '英语阅读' : '语文精读'],
    },
    problem: {
      sentences: stemLines.map((t, i) => ({ id: `S${i + 1}`, text: t })),
      options,
      subQuestions: isChoice ? [] : [{ id: 'Q1', text: `请结合上文作答第 ${slice.questionNum || '1'} 题。` }],
      ocrText: slice.text,
    },
    ...(isChoice
      ? {
          choice: {
            answer: [],
            options: options.map((o) => ({ key: o.key, verdict: 'pending', brief: '已从电子书直接录入，待对照解析核对' })),
            methodSummary: { strategy: ['回原文定位对应句段，逐项比对设错点'] },
          },
        }
      : {
          calculation: {
            derivation: { steps: [{ title: '原文定位与要点提炼', skeleton: '结合选定页码原文整理作答要点' }] },
          },
        }),
  };

  const norm = normalizeProblem(rawProb);
  const data = norm.ok ? norm.data : rawProb;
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

/**
 * 预置 1 本《高考文言文精选（3篇示范书）》（印刷第 12 / 15 / 18 页），方便零配置直接按页调取并试跑提取
 */
export async function seedDemoClassicalBook() {
  const existing = await db.get('bookPackages', 'mdbook-demo-classical-3');
  if (existing && existing.demoVersion === 2) return existing;

  const pages = [
    {
      docPage: 1,
      printedPage: 12,
      title: '《左传·曹刿论战》',
      questions: ['1', '2'],
      bodyText: `### 《左传·曹刿论战》
十年春，齐师伐我。公将战，曹刿请见。其乡人曰：“肉食者谋之，又何间焉？”刿曰：“肉食者鄙，未能远谋。”乃入见。问：“何以战？”公曰：“衣食所安，弗敢专也，必以分人。”对曰：“小惠未遍，民弗从也。”公曰：“牺牲玉帛，弗敢加也，必以信。”对曰：“小信未孚，神弗福也。”公曰：“小大之狱，虽不能察，必以情。”对曰：“忠之属也。可以一战。战则请从。”

1. 下列加点词的解释，不正确的一项是（ ）
A. 又何间焉（参与）
B. 牺牲玉帛，弗敢加也（虚夸，夸大）
C. 神弗福也（赐福，保佑）
D. 小大之狱（监狱）
2. 将文中画线句「何以战？」与「小大之狱，虽不能察，必以情」翻译成现代汉语。`,
      presetExtraction: {
        title: '《左传·曹刿论战》（第12页）',
        source: '《高考文言文精选》第12页',
        summary: '曹刿在齐国来犯前问战于鲁庄公，否定小惠与小信，肯定“以情断狱”方能取信于民而一战。',
        whiteZoneNote: '已过滤人名（曹刿）、国名（齐）及普通常见词。',
        points: [
          {
            category: 'shici',
            term: '间',
            sentence: '肉食者谋之，又何间焉？',
            meaning: '参与（动词）',
            misconception: '易按现代义误解为“间隔、中间”',
          },
          {
            category: 'shici',
            term: '狱',
            sentence: '小大之狱，虽不能察，必以情。',
            meaning: '诉讼案件（古今异义）',
            misconception: '易按现代义误解为“监狱”',
          },
          {
            category: 'huoyong',
            term: '福',
            sentence: '小信未孚，神弗福也。',
            meaning: '名词作动词：赐福，保佑',
            misconception: '表面是名词“福气”，直译会缺谓语',
          },
          {
            category: 'syntax',
            term: '何以战',
            sentence: '问：“何以战？”',
            meaning: '疑问代词宾语前置：应还原为「以何战（凭借什么作战）」',
            misconception: '容易漏掉介词“以”的宾语前置语序',
          },
        ],
        questionTraps: [
          { label: '第1题 D项', trap: '以今律古，把古义“诉讼案件”偷换为现代义“监狱”。', linkedTerm: '狱' },
        ],
      },
    },
    {
      docPage: 2,
      printedPage: 15,
      title: '《史记·鸿门宴》',
      questions: ['1', '2'],
      bodyText: `### 《史记·鸿门宴》
沛公旦日从百余骑来见项王，至鸿门，谢曰：“臣与将军戮力而攻秦，将军战河北，臣战河南，然不自意能先入关破秦，得复见将军于此。今者有小人之言，令将军与臣有郤。”……项庄拔剑起舞，项伯亦拔剑起舞，常以身翼蔽沛公，庄不得击。张良出，要项伯。项伯即入见沛公。沛公曰：“君安与项伯有故？”张良曰：“秦时与臣游，项伯杀人，臣活之。”

1. 下列对加点词的理解，有误的一项是（ ）
A. 沛公旦日从百余骑（使……跟从，带领）
B. 常以身翼蔽沛公（像翅膀一样）
C. 项伯杀人，臣活之（使……活下来）
D. 令将军与臣有郤（离开）
2. 翻译「项伯杀人，臣活之」与「常以身翼蔽沛公」。`,
      presetExtraction: {
        title: '《史记·鸿门宴》（第15页）',
        source: '《高考文言文精选》第15页',
        summary: '刘邦率骑赴鸿门赔礼化解猜忌，宴席舞剑暗藏杀机，项伯护佑、张良道出旧日救命之恩。',
        whiteZoneNote: '已过滤人名（沛公、项王、项庄、项伯、张良）及地名（鸿门、河北、河南）。',
        points: [
          {
            category: 'shici',
            term: '郤',
            sentence: '令将军与臣有郤。',
            meaning: '通“隙”，隔阂、嫌怨',
            misconception: '易误看成“退却”或“离开”',
          },
          {
            category: 'huoyong',
            term: '活',
            sentence: '项伯杀人，臣活之。',
            meaning: '动词使动用法：使……活下来（救活了他）',
            misconception: '易直译成“我活着他”，主宾逻辑不通',
          },
          {
            category: 'huoyong',
            term: '翼',
            sentence: '常以身翼蔽沛公，庄不得击。',
            meaning: '名词作状语：像鸟张开翅膀一样（遮护）',
            misconception: '易按名词“翅膀”直译漏掉比喻状语',
          },
          {
            category: 'huoyong',
            term: '从',
            sentence: '沛公旦日从百余骑来见项王。',
            meaning: '动词使动用法：使……跟从（带领一百多骑兵）',
            misconception: '易误解为“跟从一百多骑兵”导致主从颠倒',
          },
        ],
        questionTraps: [
          { label: '第1题 D项', trap: '把通假字「郤（通隙，隔阂）」望文生义曲解为“离开”。', linkedTerm: '郤' },
        ],
      },
    },
    {
      docPage: 3,
      printedPage: 18,
      title: '《后汉书·张衡传》',
      questions: ['1', '2'],
      bodyText: `### 《后汉书·张衡传》
衡少善属文，游于三辅，因入京师，观太学，遂通五经，贯六艺。虽才高于世，而无骄尚之情。常从容淡静，不好交接俗人。永元中，举孝廉不行，连辟公府不就。大将军邓骘奇其才，累召不应。……阳嘉元年，复造候风地动仪。以精铜铸成，员径八尺，合盖隆起，形似酒尊，饰以篆文山龟鸟兽之形。

1. 下列句子中加点词的用法与解释，错误的一项是（ ）
A. 衡少善属文（连缀，撰写）
B. 连辟公府不就（躲避）
C. 大将军邓骘奇其才（认为……奇特）
D. 累召不应（屡次）
2. 翻译「饰以篆文山龟鸟兽之形」与「大将军邓骘奇其才」。`,
      presetExtraction: {
        title: '《后汉书·张衡传》（第18页）',
        source: '《高考文言文精选》第18页',
        summary: '张衡博学淡泊，屡辞征辟，后精造候风地动仪并饰以精细纹样。',
        whiteZoneNote: '已过滤人名（张衡、邓骘）、年号地名（永元、阳嘉、三辅、京师）及官职名称。',
        points: [
          {
            category: 'shici',
            term: '辟',
            sentence: '举孝廉不行，连辟公府不就。',
            meaning: '征召（由中央官署征召做官，读 bì）',
            misconception: '易按现代义误解为“躲避、开辟”',
          },
          {
            category: 'huoyong',
            term: '奇',
            sentence: '大将军邓骘奇其才，累召不应。',
            meaning: '形容词意动用法：以……为奇（认为他的才能出众）',
            misconception: '易直译成形容词“奇怪的才能”，缺少谓语',
          },
          {
            category: 'syntax',
            term: '饰以篆文山龟鸟兽之形',
            sentence: '饰以篆文山龟鸟兽之形。',
            meaning: '状语后置句：还原为「以篆文山龟鸟兽之形饰（用篆文和山龟鸟兽的图案装饰）」',
            misconception: '易漏翻介词结构后置导致语序别扭',
          },
        ],
        questionTraps: [
          { label: '第1题 B项', trap: '人物传记高频官职动词「辟（征召）」被偷换为现代义“躲避”。', linkedTerm: '辟' },
        ],
      },
    },
  ];

  const bookName = '《高考文言文精选》';
  const fullMarkdown = buildFullMarkdown(bookName, pages);
  const demoBook = {
    id: 'mdbook-demo-classical-3',
    kind: 'md_book',
    demoVersion: 2,
    bookName,
    subject: 'chinese',
    sourceType: 'builtin_demo',
    originalSize: 1850000,
    markdownSize: new Blob([fullMarkdown]).size,
    baseDocPage: 1,
    basePrintedPage: 12,
    pageCount: pages.length,
    pages,
    fullMarkdown,
    isDemo: true,
    syncStatus: 'local_only',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await db.put('bookPackages', demoBook);
  return demoBook;
}

const TODAY_CL_SEED_FLAG = 'siyan_seed_today_cl_20261207_v1';

/**
 * 将今天（2026-12-07）的 3 篇文言文核心字词句（11 条）灌入「带我精读 · 当天快刷」与「认知自测本」
 */
export async function seedTodayClassicalPassages() {
  try {
    if (localStorage.getItem(TODAY_CL_SEED_FLAG) === '1') return;
  } catch {}

  const book = await seedDemoClassicalBook();
  const pages = Array.isArray(book?.pages) ? book.pages : [];
  const existing = await db.getAll('passages').catch(() => []);
  const existingTitles = new Set(existing.map((p) => p.title));

  for (let i = 0; i < pages.length; i++) {
    const pg = pages[i];
    const preset = pg?.presetExtraction;
    if (!preset || !Array.isArray(preset.points) || !preset.points.length) continue;
    if (existingTitles.has(preset.title)) continue;
    await saveClassicalPassage(preset, {
      rawText: pg.bodyText || '',
      isDemo: false,
      demoId: `cl-today-20261207-${i + 1}`,
      demoVersion: 1,
    });
  }

  try {
    localStorage.setItem(TODAY_CL_SEED_FLAG, '1');
  } catch {}
}
