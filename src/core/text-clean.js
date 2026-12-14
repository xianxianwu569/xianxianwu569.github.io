/**
 * 全局文本清洗、公式安全截断与句内高亮工具（V1.6 动作特训 & 题库运行时净化）
 *
 * 【铁律】所有清洗与截断均在前端运行时执行，绝不修改 full_md_books.json 与 614 张原图。
 */
import { stripLeadingQuestionIndex } from './dom.js';
import { renderRichText } from './tex.js';

/** 匹配 HTML 注释（含 <!--第90页--> / <!-- 第156页 --> 等）与残留孤立闭合符 */
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const UNCLOSED_COMMENT_RE = /<!--[^\n]*/g;
const STRAY_COMMENT_END_RE = /-->/g;

/** 匹配教材/电子书页码噪声、题型标头碎片与出处前缀行 */
const BOOK_HEADER_JUNK_RE = /^#+\s*\[[^\]]*?\](?:（印刷第\d+页）)?(?:>出.*)?$/gm;
const PRINTED_PAGE_TAG_RE = /[（(]\s*印刷第\s*\d+\s*页\s*[)）]/g;
const STANDALONE_PAGE_LINE_RE = /^\s*(?:[-—*·]*\s*)?(?:第\s*\d+\s*页|P\s*\d+)\s*(?:[-—*·]*)\s*$/gm;
const SOURCE_QUOTE_LINE_RE = /^\s*>\s*出处[:：][^\n]*(?:\n|$)/gm;
const MD_IMAGE_REF_RE = /!\[[^\]]*\]\([^)]*\)/g;
const MD_HEADING_PREFIX_RE = /^\s*#{1,6}\s*/gm;

/** 截断残字（如 OCR/硬切片残留在末尾的孤立词或标头残片） */
const TRAILING_DANGLE_RE = /(?:(?<=[\s。！？；，,.：:])(?:情况|如图|如图所示|如下图所示|解|答|注)|>出|>)\s*$/;

/** 章节名噪点（不适合作为审题转译触发条件） */
const CHAPTER_LABEL_RE = /^第[一二三四五六七八九十百\d]+[章节讲单元篇]/;

/** 历史遗留自动拼接的伪造占位小问（必须彻底清除，还原真实题干） */
const FAKE_SUBQ_RES = [
  /^请独立完成审题拆解与作答[，,。.]*再核对参考思路[。.]*$/,
  /^先\s*60\s*秒独立确定模型与第一刀[，,。.]*再对照双链复盘[。.]*$/,
  /^请独立完成审题拆解与作答/,
  /^先\s*60\s*秒独立确定模型与第一刀/,
];

export function isFakePlaceholderSubQuestion(raw) {
  const txt = stripLeadingQuestionIndex(String(raw ?? '')).replace(/^\s*\(\d+\)\s*/, '').trim();
  if (!txt) return true;
  return FAKE_SUBQ_RES.some((re) => re.test(txt));
}

export function filterRealSubQuestions(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((q) => {
    const txt = typeof q === 'string' ? q : q?.text;
    return !isFakePlaceholderSubQuestion(txt);
  });
}

/**
 * 拆分题干正文与开头残留的 Markdown 引用出处行。
 * 出处行只去掉开头的「> 」标记，正文文字原样保留，便于以次级浅灰小字单独渲染。
 */
export function splitStemSourceQuote(text) {
  const raw = String(text ?? '');
  if (!raw) return { stem: '', sources: [] };
  const stemLines = [];
  const sources = [];
  for (const line of raw.replace(/\r\n?/g, '\n').split('\n')) {
    const quote = line.match(/^\s*>\s?(.*)$/);
    const content = quote ? quote[1].trim() : '';
    if (quote && /^出处[:：]/.test(content)) {
      sources.push(content);
    } else {
      stemLines.push(line);
    }
  }
  return { stem: stemLines.join('\n').trim(), sources };
}

/**
 * 清洗题干、答案、解析中的 HTML 注释、孤立页码、图片占位与截断残字。
 */
export function cleanStudyText(
  raw,
  {
    stripSourceQuote = true,
    stripMarkdownHeading = false,
    stripQuestionIndex = false,
    stripTrailingDangle = true,
  } = {}
) {
  let s = String(raw ?? '');
  if (!s) return '';

  s = s
    .replace(HTML_COMMENT_RE, ' ')
    .replace(UNCLOSED_COMMENT_RE, ' ')
    .replace(STRAY_COMMENT_END_RE, ' ')
    .replace(MD_IMAGE_REF_RE, ' ')
    .replace(BOOK_HEADER_JUNK_RE, ' ')
    .replace(PRINTED_PAGE_TAG_RE, ' ')
    .replace(STANDALONE_PAGE_LINE_RE, '');

  if (stripSourceQuote) {
    s = s.replace(SOURCE_QUOTE_LINE_RE, '');
  }
  if (stripMarkdownHeading) {
    s = s.replace(MD_HEADING_PREFIX_RE, '');
  }

  s = s
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (stripQuestionIndex) {
    s = stripLeadingQuestionIndex(s);
  }

  if (stripTrailingDangle) {
    s = s.replace(TRAILING_DANGLE_RE, '').trim();
  }

  // 修复因上游残缺导致的末尾孤立未闭合 $
  s = stripUnbalancedTrailingDollar(s);

  return s.trim();
}

/** 扫描字符串，返回所有成对 $...$ / $$...$$ 公式区间的起止索引 */
function findMathSpans(str) {
  const spans = [];
  const n = str.length;
  let i = 0;
  while (i < n) {
    if (str[i] === '\\' && str[i + 1] === '$') {
      i += 2;
      continue;
    }
    if (str[i] === '$') {
      const isDisplay = str[i + 1] === '$';
      const delimLen = isDisplay ? 2 : 1;
      let j = i + delimLen;
      let end = -1;
      while (j < n) {
        if (str[j] === '\\') {
          j += 2;
          continue;
        }
        if (isDisplay) {
          if (str[j] === '$' && str[j + 1] === '$') {
            end = j + 2;
            break;
          }
        } else if (str[j] === '$') {
          end = j + 1;
          break;
        }
        j += 1;
      }
      if (end > i + delimLen) {
        spans.push({ start: i, end });
        i = end;
        continue;
      }
    }
    i += 1;
  }
  return spans;
}

/** 去除末尾未配对的孤立 $（防止 KaTeX 失败吐源码） */
function stripUnbalancedTrailingDollar(str) {
  const spans = findMathSpans(str);
  const lastEnd = spans.length ? spans[spans.length - 1].end : 0;
  const tail = str.slice(lastEnd);
  const strayIdx = tail.search(/(?<!\\)\$/);
  if (strayIdx >= 0) {
    return str.slice(0, lastEnd + strayIdx).trim();
  }
  return str;
}

/**
 * 公式安全截断：
 * - 先清洗 HTML 注释与页码噪声；
 * - 绝不在 $...$ / $$...$$ 公式内部拦腰截断；
 * - 优先回退到自然断句标点处，避免留下截断残字（如「情况」）。
 */
export function safeTruncateRichText(raw, maxChars = 160, opts = {}) {
  const clean = cleanStudyText(raw, { stripQuestionIndex: true, ...opts });
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;

  const spans = findMathSpans(clean);
  let cut = maxChars;

  // 若切点落入公式内部，优先扩完短公式（≤40字），否则退回公式开头
  for (const sp of spans) {
    if (cut > sp.start && cut < sp.end) {
      cut = sp.end - sp.start <= 40 && sp.end <= maxChars + 36 ? sp.end : sp.start;
      break;
    }
  }

  let head = clean.slice(0, cut);
  // 尽量对齐到最近断句标点（避免切碎词尾），同时不越过已保护的公式
  const minKeep = Math.floor(maxChars * 0.55);
  let bestPunct = -1;
  for (let i = head.length - 1; i >= minKeep; i--) {
    if (/[。！？；，,.;:：]/.test(head[i])) {
      const inMath = spans.some((sp) => i >= sp.start && i < sp.end);
      if (!inMath) {
        bestPunct = i + 1;
        break;
      }
    }
  }
  if (bestPunct > minKeep) {
    head = head.slice(0, bestPunct);
  }

  head = stripUnbalancedTrailingDollar(head.trim()).replace(TRAILING_DANGLE_RE, '').trim();
  if (!head) return '';
  return head.length < clean.length ? `${head.replace(/[，,、；;：:]$/, '')}…` : head;
}

/**
 * 统计清洗后的有效字符数（用于首步破题 / 坑点狙击 / 审题转译的非空准入过滤，必须 ≥ 6）。
 */
export function countEffectiveChars(raw) {
  const clean = cleanStudyText(raw, { stripMarkdownHeading: true, stripTrailingDangle: false });
  if (!clean) return 0;
  // 去除纯标点、空白、常见 LaTeX 控制符花括号
  const stripped = clean
    .replace(/\\[a-zA-Z]+/g, 'X')
    .replace(/[\s\p{P}\p{S}]+/gu, '');
  return stripped.length;
}

/** 判断文本是否为章节名或退化无意义串 */
export function isNoiseOrChapterLabel(text) {
  const clean = cleanStudyText(text, { stripMarkdownHeading: true });
  if (!clean) return true;
  if (CHAPTER_LABEL_RE.test(clean) && clean.length <= 22) return true;
  if (/^#\[题型/.test(clean)) return true;
  return false;
}

/**
 * 从教材原始解析（如 `### 思路分析\n\n...`）中提取清洗后的第一条有效思路句。
 */
export function extractFirstCleanSentence(analysisText, maxChars = 130) {
  let clean = cleanStudyText(analysisText, { stripMarkdownHeading: true, stripTrailingDangle: true });
  if (!clean) return '';
  clean = clean
    .replace(/^(?:思路分析|满分解答|精要点评|【解析】|解析)[:：\s]*/i, '')
    .replace(/\n+(?:满分解答|精要点评|解答)[:：\s]*[\s\S]*$/i, '')
    .trim();
  if (!clean) return '';

  // 按句末标点切出第一条完整句（不在 $...$ 内切分）
  const spans = findMathSpans(clean);
  let endIdx = -1;
  for (let i = 0; i < clean.length; i++) {
    if (/[。！？.]/.test(clean[i])) {
      // 跳过小数点（如 1.7）与公式内句点
      if (clean[i] === '.' && /\d/.test(clean[i - 1] || '') && /\d/.test(clean[i + 1] || '')) continue;
      const inMath = spans.some((sp) => i >= sp.start && i < sp.end);
      if (!inMath && i >= 12) {
        endIdx = i + 1;
        break;
      }
    }
  }
  const firstSent = endIdx > 0 ? clean.slice(0, endIdx).trim() : clean;
  return safeTruncateRichText(firstSent, maxChars, { stripQuestionIndex: false });
}

/**
 * 按标点把题干切分为完整短句（严禁在 $...$ / $$...$$ 公式内部切分）。
 */
export function splitStemIntoClauses(stem) {
  const clean = cleanStudyText(stem, { stripQuestionIndex: true });
  if (!clean) return [];
  const spans = findMathSpans(clean);
  const clauses = [];
  let start = 0;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const isBreak = ch === '\n' || /[。！？；，,]/.test(ch) || (ch === '.' && !(/\d/.test(clean[i - 1] || '') && /\d/.test(clean[i + 1] || '')));
    if (!isBreak) continue;
    const inMath = spans.some((sp) => i >= sp.start && i < sp.end);
    if (inMath) continue;

    const seg = clean.slice(start, i + 1).trim();
    if (seg) clauses.push({ text: seg, start, end: i + 1 });
    start = i + 1;
  }
  if (start < clean.length) {
    const tail = clean.slice(start).trim();
    if (tail) clauses.push({ text: tail, start, end: clean.length });
  }
  return clauses;
}

/**
 * 在题干原句中精准定位触发条件所在的完整短句，返回供审题转译内联高亮的原文片段与目标短句。
 * 绝不把单个词（如「光滑」）孤零零浮在题干上方！
 */
export function locateClauseForCue(rawStem, cue) {
  const cleanStem = cleanStudyText(rawStem, { stripQuestionIndex: true });
  const cleanCue = cleanStudyText(cue, { stripTrailingDangle: false });
  if (!cleanStem) {
    return { stemText: cleanCue, highlightClause: cleanCue };
  }

  const clauses = splitStemIntoClauses(cleanStem);
  if (!clauses.length) {
    return { stemText: safeTruncateRichText(cleanStem, 160), highlightClause: cleanCue || cleanStem };
  }

  let hitIdx = -1;
  if (cleanCue) {
    hitIdx = clauses.findIndex((c) => c.text.includes(cleanCue));
  }

  // 若未直接精确命中，尝试按关键字拆词匹配
  if (hitIdx < 0 && cleanCue) {
    const tokens = cleanCue.split(/[\s、，,/·\-—]+/).filter((t) => t.length >= 2);
    for (const tk of tokens) {
      hitIdx = clauses.findIndex((c) => c.text.includes(tk));
      if (hitIdx >= 0) break;
    }
  }

  if (hitIdx < 0) {
    // 退选首个含实质条件的非「如图所示」短句
    hitIdx = clauses.findIndex((c) => c.text.length >= 8 && !/^如图所示[，,。.]?$/.test(c.text));
    if (hitIdx < 0) hitIdx = 0;
  }

  let targetClause = clauses[hitIdx].text.replace(/[，,。；;.!！？\s]+$/, '').trim();
  // 如果命中的短句过短（<6字）且前后有相邻短句，合并成完整条件短句
  if (targetClause.length < 6 && hitIdx + 1 < clauses.length) {
    targetClause = `${clauses[hitIdx].text}${clauses[hitIdx + 1].text}`.replace(/[，,。；;.!！？\s]+$/, '').trim();
  }

  // 取以命中短句为中心的完整上下文（≤160字，绝不截断公式与高亮短句）
  let windowStart = Math.max(0, hitIdx - 1);
  let windowEnd = Math.min(clauses.length - 1, hitIdx + 2);
  let snippet = clauses.slice(windowStart, windowEnd + 1).map((c) => c.text).join('');
  while (snippet.length > 165 && windowEnd > hitIdx) {
    windowEnd -= 1;
    snippet = clauses.slice(windowStart, windowEnd + 1).map((c) => c.text).join('');
  }
  while (snippet.length > 165 && windowStart < hitIdx) {
    windowStart += 1;
    snippet = clauses.slice(windowStart, windowEnd + 1).map((c) => c.text).join('');
  }
  if (!snippet.includes(targetClause)) {
    snippet = clauses[hitIdx].text;
  }

  return {
    stemText: stripUnbalancedTrailingDollar(snippet.trim()),
    highlightClause: stripUnbalancedTrailingDollar(targetClause),
  };
}

/**
 * 将题干原句渲染为 KaTeX 富文本 HTML，并在原句内部用暖琥珀 <mark class="tr-amber-mark"> 高亮目标完整短句。
 */
export function renderHighlightedStemHtml(rawStem, highlightClause) {
  const cleanStem = cleanStudyText(rawStem, { stripQuestionIndex: true });
  const target = cleanStudyText(highlightClause, { stripTrailingDangle: false });
  if (!cleanStem) return '';
  if (!target) return renderRichText(cleanStem);

  const idx = cleanStem.indexOf(target);
  if (idx < 0) {
    return renderRichText(cleanStem);
  }
  const before = cleanStem.slice(0, idx);
  const hit = cleanStem.slice(idx, idx + target.length);
  const after = cleanStem.slice(idx + target.length);
  return `${renderRichText(before)}<mark class="tr-amber-mark" data-testid="translate-inline-mark">${renderRichText(hit)}</mark>${renderRichText(after)}`;
}
