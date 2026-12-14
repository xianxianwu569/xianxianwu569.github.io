/**
 * 语文精读室 V1 · 纯逻辑与数据层（Task 6）
 * ---------------------------------------------------------------------------
 * 范围硬边界：
 * 1. 只服务语文阅读层，不碰理科题库、相似度算法与 core/merge.js。
 * 2. 四轮入队复用统一函数 enrollToFourRoundReview()，不另造复习字段。
 * 3. 现代文停顿句使用独立 localStorage 键，不污染知识库 notes 与理科数据。
 * 4. 交付层（作文十类错因）默认折叠锁定，仅从封闭词典读取标签。
 */

import { escapeHTML } from './dom.js';
import { db } from './db.js';
import { bus } from './bus.js';
import { CHINESE } from './taxonomy-dictionary.js';
import { enrollToFourRoundReview, applyReviewStatus } from './review-enroll.js';
import { buildSnapshot, SNAPSHOT_KEY } from './review-snapshot.js';
import { startOfDay, DAY } from './review.js';
import { syncPassageDay0Flag } from './classical.js';

export const BLIND_SECONDS = 30;
export const PAUSE_REVIEW_DAYS = 7;
export const PAUSE_NOTES_KEY = 'bojian_chinese_pause_notes_v1';
export const PARA_NOTES_KEY = 'bojian_chinese_para_notes_v1';
export const LAYER_CUTS_KEY = 'bojian_chinese_layer_cuts_v1';
export const LAYER_ANALYSIS_KEY = 'bojian_chinese_layer_analysis_v1';
export const WHITE_ZONE_SELECTIONS_KEY = 'bojian_chinese_whitezone_sel_v1';
export const MODERN_ESSAYS_KEY = 'bojian_chinese_modern_essays_v1';
export const DELIVERY_LAYER_COLLAPSED = true;

export const READING_ANOMALIES = CHINESE.readingLayer.anomalies;
export const CLASSICAL_ARCHETYPES = CHINESE.readingLayer.classicalArchetypes;
export const DELIVERY_FAULTS = CHINESE.deliveryLayer.faults;

export const LOGIC_ROLES = Object.freeze([
  Object.freeze({ key: 'thesis', label: '论点 / 中心句', className: 'is-thesis' }),
  Object.freeze({ key: 'evidence', label: '论据论证', className: 'is-evidence' }),
  Object.freeze({ key: 'hinge', label: '枢纽词', className: 'is-hinge' })
]);

const ROLE_KEYS = LOGIC_ROLES.map((r) => r.key);
const ROLE_MAP = Object.fromEntries(LOGIC_ROLES.map((r) => [r.key, r]));

export function normalizeLogicRole(raw) {
  const s = String(raw || '').trim();
  if (ROLE_KEYS.includes(s)) return s;
  if (s.includes('论点') || s.includes('中心')) return 'thesis';
  if (s.includes('论据') || s.includes('论证')) return 'evidence';
  if (s.includes('枢纽') || s.includes('关键')) return 'hinge';
  return null;
}

/** 顶部全篇总纲条：优先读 JSON 显式字段，缺失时诚实标注，不编造。 */
export function deriveThesisBar(passage = {}, points = []) {
  const list = Array.isArray(points) ? points : [];
  const locatorSeed = list.find((p) => p && p.sentence) || null;
  return {
    thesis: String(passage?.thesis || '').trim() || '总论点未标注',
    locator: String(passage?.locator || '').trim() || (locatorSeed ? `定位句：${locatorSeed.sentence}` : '定位句未标注'),
    thread: String(passage?.thread || passage?.summary || '').trim() || '一句话脉络待梳理'
  };
}

/** 右栏「骨」节点：优先读 passage.outline；缺失时按已收录字词的可锚定原句生成。 */
export function deriveSkeletonNodes(passage = {}, points = []) {
  const list = Array.isArray(points) ? points : [];
  const custom = Array.isArray(passage?.outline) ? passage.outline : [];
  if (custom.length) {
    return custom.map((n, i) => {
      const role = normalizeLogicRole(n?.role) || ROLE_KEYS[i % ROLE_KEYS.length];
      return {
        id: String(n?.id || `node-${i + 1}`),
        role,
        roleClass: ROLE_MAP[role].className,
        label: String(n?.label || ROLE_MAP[role].label),
        anchor: String(n?.anchor || ''),
        pointIds: Array.isArray(n?.pointIds) ? n.pointIds.map(String) : [],
        archetype: String(n?.archetype || '')
      };
    });
  }

  return list.slice(0, 6).map((pt, i) => {
    const role = ROLE_KEYS[i % ROLE_KEYS.length];
    return {
      id: `node-${i + 1}`,
      role,
      roleClass: ROLE_MAP[role].className,
      label: `${ROLE_MAP[role].label} · ${i + 1}`,
      anchor: String(pt?.sentence || pt?.term || ''),
      pointIds: [String(pt?.id || `pt-${i + 1}`)],
      archetype: String(passage?.archetype || '')
    };
  });
}

/**
 * 左文按真实文本片段切段并与右栏节点对齐。
 * 原文缺失时退化为「各考点原句逐行拼接」，绝不拿标题或模型硬凑骨架。
 */
export function buildAlignedSegments(rawText, nodes = [], points = []) {
  const list = Array.isArray(points) ? points : [];
  const nodeList = Array.isArray(nodes) ? nodes : [];
  const fallback = Array.from(new Set(list.map((p) => String(p?.sentence || '').trim()).filter(Boolean))).join('\n');
  const text = String(rawText || '').trim() || fallback;
  if (!text) return [];

  const hits = [];
  for (const pt of list) {
    const sentence = String(pt?.sentence || '').trim();
    if (!sentence) continue;
    const start = text.indexOf(sentence);
    if (start < 0) continue;
    hits.push({ start, end: start + sentence.length, pointId: String(pt.id), pt });
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);

  const merged = [];
  for (const hit of hits) {
    const last = merged[merged.length - 1];
    if (last && hit.start < last.end) continue;
    merged.push(hit);
  }

  const pieces = [];
  let cursor = 0;
  for (const hit of merged) {
    if (hit.start > cursor) {
      pieces.push({ start: cursor, end: hit.start, text: text.slice(cursor, hit.start), hits: [] });
    }
    pieces.push({ start: hit.start, end: hit.end, text: text.slice(hit.start, hit.end), hits: [hit] });
    cursor = hit.end;
  }
  if (cursor < text.length) pieces.push({ start: cursor, end: text.length, text: text.slice(cursor), hits: [] });
  if (!pieces.length) pieces.push({ start: 0, end: text.length, text, hits: [] });

  return pieces.map((piece, i) => {
    const pointIds = piece.hits.map((x) => x.pointId);
    const owner = nodeList.find((n) => (n.pointIds || []).some((pid) => pointIds.includes(pid))) || null;
    const hasTerm = piece.hits.some((x) => {
      const term = String(x.pt?.term || '').trim();
      return term && piece.text.includes(term);
    });
    return {
      id: `seg-${i + 1}`,
      index: i,
      text: piece.text,
      start: piece.start,
      end: piece.end,
      pointIds,
      nodeId: owner ? owner.id : null,
      role: owner ? owner.role : null,
      roleClass: owner ? owner.roleClass : '',
      isTerm: hasTerm
    };
  });
}

/** 点正文 → 亮右栏节点的状态解析。 */
export function linkStateFromText(segments, segmentIndex) {
  const seg = Array.isArray(segments) ? segments[segmentIndex] : null;
  if (!seg) return null;
  return { segmentId: seg.id, segmentIndex: seg.index, nodeId: seg.nodeId, pointIds: [...seg.pointIds] };
}

/** 点节点 → 定位原文片段的状态解析。 */
export function linkStateFromNode(segments, nodeId) {
  const idx = (Array.isArray(segments) ? segments : []).findIndex((s) => s.nodeId === nodeId);
  if (idx < 0) return null;
  const seg = segments[idx];
  return { segmentId: seg.id, segmentIndex: seg.index, nodeId, pointIds: [...seg.pointIds] };
}

/** 30 秒释义抽背：完整保留原句，仅在目标考点词上叠加暖琥珀底纹与下划线（模拟考场加点词）。 */
export function highlightTermInSentence(sentence, term) {
  const s = String(sentence || '');
  const t = String(term || '').trim();
  if (!t || !s.includes(t)) return escapeHTML(s);
  const [before, ...rest] = s.split(t);
  const after = rest.join(t);
  return `${escapeHTML(before)}<mark class="cn-term-highlight">${escapeHTML(t)}</mark>${escapeHTML(after)}`;
}

export function formatCountdown(secondsRemaining) {
  const n = Math.max(0, Math.min(BLIND_SECONDS, Math.floor(Number(secondsRemaining) || 0)));
  return `00:${String(n).padStart(2, '0')}`;
}

/**
 * 「跳过自检，直接入 4 轮」：不强制拦截、不伪造已答对。
 * 复用统一入队器把 day0Done 标为已完成、轮次回到第 1 天，并留下 skip 日志与可撤销快照。
 */
export async function skipBlindSelfCheck(pointId, now = Date.now()) {
  const pt = await db.get('classicalPoints', pointId);
  if (!pt) return null;
  const base = {
    ...pt,
    day0Done: true,
    round: 0,
    totalRounds: pt.totalRounds || 4,
    nextDue: startOfDay(now) + DAY,
    startAt: pt.startAt || now,
    skippedBlind: true,
    [SNAPSHOT_KEY]: buildSnapshot(pt, 'skip-blind', now),
    history: [...(Array.isArray(pt.history) ? pt.history : []), { stage: 'day0', at: now, result: 'skip' }],
  };
  const enrolled = enrollToFourRoundReview(base, now);
  const out = applyReviewStatus(enrolled, now);
  await db.put('classicalPoints', out);
  await syncPassageDay0Flag(pt.passageId, now);
  return out;
}

/* ---------------------- 现代文停顿句收集本 · 还原法 ---------------------- */

function resolveStorage(storage) {
  if (storage) return storage;
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

export function loadPauseNotes(storage) {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const parsed = JSON.parse(store.getItem(PAUSE_NOTES_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((n) => n && typeof n === 'object') : [];
  } catch {
    return [];
  }
}

export function savePauseNotes(notes, storage, { silent = false } = {}) {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    store.setItem(PAUSE_NOTES_KEY, JSON.stringify(Array.isArray(notes) ? notes : []));
    if (!silent && !storage) {
      bus.emit('chineseStudy:changed', { kind: 'pauseNotes' });
      bus.emit('db:changed', { storeName: 'pauseNotes' });
    }
    return true;
  } catch {
    return false;
  }
}

/** 当场只摘录句子与出处，零分析负担。 */
export function createPauseNote({ text, source = '' }, now = Date.now()) {
  const clean = String(text || '').trim();
  return {
    id: `pause-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    text: clean,
    source: String(source || '').trim(),
    createdAt: now,
    reviewDueAt: now + PAUSE_REVIEW_DAYS * DAY,
    stage: 'collected',
    plainRewrite: '',
    loss: '',
    anomalyCode: null,
    restoredAt: null,
  };
}

export function isPauseNoteDue(note, now = Date.now()) {
  return Boolean(note) && note.stage === 'collected' && Number(note.reviewDueAt) <= now;
}

/**
 * 孙绍振还原法三步：替换平话 → 对比损失 → 从 9 大语言反常枚举中命名。
 */
export function applyRestore(note, { plainRewrite = '', loss = '', anomalyCode = '' } = {}, now = Date.now()) {
  if (!note) return null;
  const code = READING_ANOMALIES.some((a) => a.code === anomalyCode) ? anomalyCode : null;
  return {
    ...note,
    plainRewrite: String(plainRewrite || '').trim(),
    loss: String(loss || '').trim(),
    anomalyCode: code,
    stage: code ? 'restored' : 'collected',
    restoredAt: code ? now : null,
  };
}

export function summarizeBlindSpots(notes) {
  const counts = new Map();
  for (const n of Array.isArray(notes) ? notes : []) {
    if (!n?.anomalyCode) continue;
    counts.set(n.anomalyCode, (counts.get(n.anomalyCode) || 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([code, count]) => {
      const a = READING_ANOMALIES.find((x) => x.code === code);
      return { code, name: a ? a.name : code, count };
    })
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

/* ---------------------- 文言文脏数据清洗与习题剥离（运行时解析） ---------------------- */

const QUESTION_LINE_RE = /^\s*(?:\d{1,2}\s*[.、．]|（\d{1,2}）|\(\d{1,2}\))\s*(?:文中|材料|下列|把|请|根据|结合|对|关于|补写|分析|试据|阅读下面|解释|赏析|判断|指出|为什么|如何|哪些)/;
const NUMBERED_SCORE_RE = /^\s*(?:\d{1,2}\s*[.、．]|（\d{1,2}）|\(\d{1,2}\)).*(?:（\s*\d+\s*分\s*）|\(\s*\d+\s*分\s*\)|正确的一项|不正确的一项|句读|断句|翻译成现代汉语)/;
const OPTION_LINE_RE = /^\s*[A-D]\s*[.、．]\s*\S/;
const INLINE_OPTIONS_RE = /(?:^|\s)A\s*[.、．]\s*.+\s+B\s*[.、．]\s*.+/;
const TRANSLATION_HEAD_RE = /^\s*(?:#{1,6}\s*)?(?:【(?:参考译文|译文|参考答案|答案|答案解析|解析|考点|精析|参考答案与解析)】|(?:参考译文|译文|参考答案|答案解析|解析)\s*[:：]?)\s*$/;
const EXERCISE_INTRO_RE = /^\s*(?:#{1,6}\s*)?(?:题组\s*\d+|基础题组|进阶题组|阅读下面.*完成.*题|文言文阅读)/;
const SUB_LABEL_RE = /^\s*(?:#{1,6}\s*)?(?:【\s*(材料[一二三四五1-5]|甲|乙|丙|丁)\s*】|(材料[一二三四五1-5])\s*[:：]?|#{1,6}\s*(甲|乙|丙|丁))\s*$/;
const INLINE_MATERIAL_PREFIX_RE = /^\s*(?:【\s*(材料[一二三四五1-5]|甲|乙|丙|丁)\s*】|(材料[一二三四五1-5])\s*[:：])\s*(.+)$/;
const SOURCE_LINE_RE = /^\s*[（(](?:节选|摘编|选)自[^）)]+[）)]\s*$/;
const FOOTNOTE_LINE_RE = /^\s*(?:【注】|注\s*[:：])/;
const ISOLATED_PAGE_RE = /^\s*(?:第\s*\d+\s*页|[-—–]\s*\d+\s*[-—–]|Page\s*\d+|\d{1,3})\s*$/i;

/**
 * 运行时彻底清除 HTML 注释（如 `<!-- 第156页 -->`）、孤立页码行、多余 Markdown 噪音与粗暴上标符号。
 */
export function cleanRawClassicalText(rawText) {
  let s = String(rawText || '').replace(/\r\n?/g, '\n');
  // 1. 彻底清除所有 HTML 注释（单行与跨行）
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  // 2. 清除 Markdown 图片残留引用
  s = s.replace(/!\[[^\]]*\]\([^)]+\)/g, '');
  // 3. 清洗 MinerU 残留的 LaTeX 脚注上标（如 $^{①}$、$^{2}$ → ① / 2）
  s = s.replace(/\$\s*\^\s*\{([^}]+)\}\s*\$/g, '$1');
  // 4. 逐行去除孤立页码行与首尾多余空白
  const lines = s
    .split('\n')
    .map((ln) => ln.replace(/[ \t]+$/g, ''))
    .filter((ln) => !ISOLATED_PAGE_RE.test(ln));
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function isExerciseLine(ln) {
  return (
    QUESTION_LINE_RE.test(ln) ||
    NUMBERED_SCORE_RE.test(ln) ||
    OPTION_LINE_RE.test(ln) ||
    INLINE_OPTIONS_RE.test(ln)
  );
}

/**
 * 严格分离「纯净文言原文」与「文首/文末残留习题、ABCD 选项、译文答案解析」：
 * - 纯净正文按自然段输出，保证第 1 段永远是真正的文言文原文；
 * - 剥离的随篇真题与选项归集到 `exercises[]`，译文解析归集到 `translations[]`，注释归集到 `footnotes[]`。
 */
export function parseClassicalStudyDocument(rawText, points = []) {
  const cleaned = cleanRawClassicalText(rawText);
  const rawLines = cleaned ? cleaned.split('\n').map((l) => l.trim()).filter(Boolean) : [];

  const paragraphs = [];
  const blocks = [];
  const exercises = [];
  const translations = [];
  const footnotes = [];
  let sourceLine = '';

  let section = 'lead'; // 'lead' | 'prose' | 'exercise' | 'translation'
  let curExercise = null;
  let hadDirtyData = String(rawText || '').includes('<!--');

  const pushBanner = (text, subKind = 'material') => {
    const clean = String(text || '').trim();
    if (!clean) return;
    blocks.push({ kind: 'banner', subKind, text: clean });
  };

  const pushProse = (text) => {
    const clean = String(text || '').trim();
    if (!clean) return;
    const paraIndex = paragraphs.length;
    paragraphs.push(clean);
    blocks.push({ kind: 'prose', text: clean, paraIndex });
  };

  const flushExercise = () => {
    if (curExercise && (curExercise.stem || curExercise.options.length)) {
      exercises.push(curExercise);
    }
    curExercise = null;
  };

  for (const ln of rawLines) {
    // 译文/答案解析标题行
    if (TRANSLATION_HEAD_RE.test(ln)) {
      flushExercise();
      section = 'translation';
      hadDirtyData = true;
      continue;
    }

    // 题组引导头（如 "### 题组 3 阅读下面的文字，完成10~14题。"）→ 标志着新篇纯净正文即将开始
    if (EXERCISE_INTRO_RE.test(ln)) {
      flushExercise();
      section = 'prose';
      hadDirtyData = true;
      continue;
    }

    // 注释行（【注】...）
    if (FOOTNOTE_LINE_RE.test(ln)) {
      flushExercise();
      footnotes.push(ln.replace(/^\s*【注】\s*/, '注：'));
      continue;
    }

    // 出处行（(节选自《...》)）→ 渲染为通栏出处眉标，绝不占「第 1 段」
    if (SOURCE_LINE_RE.test(ln)) {
      const cleanSrc = ln.replace(/^[（(]|[）)]$/g, '').trim();
      if (!sourceLine) sourceLine = cleanSrc;
      else sourceLine = `${sourceLine} / ${cleanSrc}`;
      pushBanner(cleanSrc, 'source');
      continue;
    }

    // 处于译文/解析区块中
    if (section === 'translation') {
      translations.push(ln.replace(/^#{1,6}\s*/, ''));
      continue;
    }

    // 识别选择题干或选项行（无论出现在文首残留还是文末）
    if (isExerciseLine(ln)) {
      hadDirtyData = true;
      section = 'exercise';
      if (OPTION_LINE_RE.test(ln)) {
        if (!curExercise) curExercise = { stem: '', options: [] };
        curExercise.options.push(ln);
      } else if (INLINE_OPTIONS_RE.test(ln) && !QUESTION_LINE_RE.test(ln) && !NUMBERED_SCORE_RE.test(ln)) {
        if (!curExercise) curExercise = { stem: '', options: [] };
        curExercise.options.push(ln);
      } else {
        flushExercise();
        // 处理题干与 A/B/C/D 选项粘连在同一行的情况
        const inlineOptIdx = ln.search(/\s+A\s*[.、．]\s*/);
        if (inlineOptIdx > 8) {
          curExercise = {
            stem: ln.slice(0, inlineOptIdx).trim(),
            options: [ln.slice(inlineOptIdx).trim()],
          };
        } else {
          curExercise = { stem: ln, options: [] };
        }
      }
      continue;
    }

    // 独立材料眉标（材料一：/【甲】/### 甲）→ 始终渲染为通栏眉标条，绝不占「第 1 段」
    const subOnly = ln.match(SUB_LABEL_RE);
    if (subOnly) {
      flushExercise();
      section = 'prose';
      const label = (subOnly[1] || subOnly[2] || subOnly[3] || '').trim();
      pushBanner(label.startsWith('材料') ? label : `材料 · ${label}`, 'material');
      continue;
    }

    // 若材料眉标与正文写在同一行（如「材料一：六国破灭……」或「【甲】吾妻之美我者……」），拆成眉标条 + 正文
    const inlineMat = ln.match(INLINE_MATERIAL_PREFIX_RE);
    if (inlineMat && inlineMat[3] && inlineMat[3].trim().length >= 4) {
      flushExercise();
      section = 'prose';
      const label = (inlineMat[1] || inlineMat[2] || '').trim();
      pushBanner(label.startsWith('材料') ? label : `材料 · ${label}`, 'material');
      pushProse(inlineMat[3].trim());
      continue;
    }

    // 若刚刚在习题区块中，遇到断句题的 A/B/C/D/E/F 标号句（如 "陛下A 若B 一言C..."）也归入当前习题
    if (section === 'exercise') {
      const hasBreakMarkers = /[A-H]\s*[\u4e00-\u9fff]+[A-H]/.test(ln);
      const isShortContinuation = /^\s*(?:（\d）|\(\d\))/.test(ln);
      if (hasBreakMarkers || isShortContinuation) {
        if (!curExercise) curExercise = { stem: ln, options: [] };
        else curExercise.options.push(ln);
        continue;
      }
      // 习题之后残留的短问答继续留在当前习题
      if (curExercise && ln.length < 60 && /[？?分）)]$/.test(ln)) {
        curExercise.options.push(ln);
        continue;
      }
    }

    // 正常文言正文段（清洗残留 ### 前缀）
    flushExercise();
    section = 'prose';
    const cleanLine = ln.replace(/^#{1,6}\s*/, '').trim();
    if (cleanLine) pushProse(cleanLine);
  }
  flushExercise();

  // 若原始文本清洗后无段落，则从考点原句兜底拼接
  const fallbackList = Array.from(
    new Set((Array.isArray(points) ? points : []).map((p) => String(p?.sentence || '').trim()).filter(Boolean))
  );
  const finalParagraphs = paragraphs.length ? paragraphs : fallbackList;
  const finalBlocks = blocks.some((b) => b.kind === 'prose')
    ? blocks
    : finalParagraphs.map((text, paraIndex) => ({ kind: 'prose', text, paraIndex }));

  return {
    cleanProse: finalParagraphs.join('\n'),
    paragraphs: finalParagraphs,
    blocks: finalBlocks,
    sourceLine,
    footnotes,
    exercises,
    translations,
    hadDirtyData,
  };
}

const CLASSICAL_FUNCTION_WORDS = [
  { word: '然则', role: '转折推论', tip: '既然如此，那么……（承上启下引出结论）' },
  { word: '虽然', role: '让步转折', tip: '虽然如此（古今异义：两个单音词）' },
  { word: '是以', role: '因果枢纽', tip: '因此、所以（宾语前置标志）' },
  { word: '于是', role: '顺承枢纽', tip: '在这时 / 因此（推动叙事或议论转进）' },
  { word: '况', role: '递进反问', tip: '何况……呢（以轻推重，强化论点）' },
  { word: '岂', role: '反问语气', tip: '难道……吗（反问表强烈肯定/否定）' },
  { word: '盖', role: '发语析因', tip: '大概 / 因为（引出原因或深层判断）' },
  { word: '故', role: '因果收束', tip: '所以 / 因此（引出阶段性结论）' },
  { word: '遂', role: '顺承结果', tip: '于是 / 终于（引出动作结果）' },
  { word: '乃', role: '转折/判断', tip: '于是 / 竟然 / 就是（需依语境辨顺逆）' },
  { word: '则', role: '假设/对比', tip: '就 / 却（常构成正反对照骨架）' },
  { word: '而', role: '连词枢纽', tip: '并列 / 顺承 / 转折 / 修饰（精读必辨方向）' },
  { word: '以', role: '介词/目的', tip: '凭借 / 因为 / 用来（高频一词多义）' },
];

const PATTERN_RULES = [
  { name: '判断句式', re: /[^，。！？；]{2,12}者，[^，。！？；]{1,12}也/, tip: '“……者，……也”典型判断句，点破事物本质或因果。' },
  { name: '反问强化', re: /(?:岂|何|安|庸|况)[^，。！？；]{2,18}[乎哉邪耶？?]/, tip: '反问句式以退为进，翻译须把肯定/否定方向翻准。' },
  { name: '被动句式', re: /(?:见[^，。！？；]{1,6}于|为[^，。！？；]{1,8}所)/, tip: '典型被动标志，注意主语是动作承受者，严防主被动颠倒。' },
  { name: '否定前置', re: /(?:不|莫|未|无)(?:自|之|己|我)[\u4e00-\u9fff]/, tip: '疑似否定句代词宾语前置，需将代词宾语还原至动词后翻译。' },
];

function quoteSnippetAround(text, word) {
  const idx = text.indexOf(word);
  if (idx < 0) return '';
  const start = Math.max(0, text.lastIndexOf('，', idx - 1) + 1, text.lastIndexOf('。', idx - 1) + 1);
  let end = text.length;
  for (const sep of ['，', '。', '；', '！', '？']) {
    const p = text.indexOf(sep, idx + word.length);
    if (p > 0 && p < end) end = p;
  }
  return text.slice(start, Math.min(end, start + 22)).trim();
}

/**
 * 针对非预设精讲篇目，基于该段真实文本动态提取「已收录考点 / 虚词枢纽 / 句式特征」线索，
 * 彻底杜绝机械重复的占位废话。
 */
export function extractDynamicParagraphClues(paraText, paraPoints = []) {
  const text = String(paraText || '').trim();
  const pts = Array.isArray(paraPoints) ? paraPoints : [];
  const clues = [];

  // 1. 本段已收录字词考点
  if (pts.length) {
    clues.push({
      kind: 'points',
      tag: '收录考点',
      cls: 'is-thesis',
      items: pts.map((p) => `「${p.term}」：${p.meaning || '待补释义'}`),
    });
  }

  // 2. 从本段真实文本检索高频虚词与逻辑枢纽（最多取 3 个真实命中）
  const foundFunc = [];
  for (const fw of CLASSICAL_FUNCTION_WORDS) {
    if (text.includes(fw.word)) {
      const snip = quoteSnippetAround(text, fw.word);
      foundFunc.push(`「${fw.word}」（${fw.role}）${snip ? `— ${snip}` : ''}`);
      if (foundFunc.length >= 3) break;
    }
  }
  if (foundFunc.length) {
    clues.push({
      kind: 'hinge',
      tag: '虚词枢纽',
      cls: 'is-hinge',
      items: foundFunc,
    });
  }

  // 3. 从本段真实文本检测特殊句式特征
  const foundPatterns = [];
  for (const pr of PATTERN_RULES) {
    const m = text.match(pr.re);
    if (m) {
      foundPatterns.push(`${pr.name}：「${m[0].trim()}」— ${pr.tip}`);
    }
  }
  if (foundPatterns.length) {
    clues.push({
      kind: 'pattern',
      tag: '句式线索',
      cls: 'is-evidence',
      items: foundPatterns.slice(0, 2),
    });
  }

  // 4. 若该段极短（如仅标头【甲】）且无上述线索，仅给出一句实事求是的短提示
  if (!clues.length && text) {
    const firstClause = text.split(/[。！？]/)[0]?.trim() || text.slice(0, 24);
    clues.push({
      kind: 'excerpt',
      tag: '句段锚点',
      cls: 'is-evidence',
      items: [`本段起句：「${firstClause.slice(0, 28)}」`],
    });
  }

  return clues;
}

/* ---------------------- 段落自注持久化（独立 localStorage 键，不污染理科 notes） ---------------------- */

export function loadParaSelfNotes(storage) {
  const store = resolveStorage(storage);
  if (!store) return {};
  try {
    const parsed = JSON.parse(store.getItem(PARA_NOTES_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveParaSelfNote(passageId, paraIndex, text, storage) {
  const store = resolveStorage(storage);
  const pid = String(passageId || '').trim();
  if (!pid) return {};
  const all = loadParaSelfNotes(store);
  const key = `${pid}#p${paraIndex}`;
  const clean = String(text || '').trim();
  if (clean) all[key] = clean;
  else delete all[key];
  if (store) {
    try {
      store.setItem(PARA_NOTES_KEY, JSON.stringify(all));
    } catch { /* ignore */ }
  }
  return all;
}

/* ---------------------- 「跳过自检，直接入 4 轮」与状态重置闭环 ---------------------- */

/** 当篇目尚无手动收录字词时，从清洗后的真实文言正文中自动提取 1~3 个核心考点锚点 */
export function extractAutoCorePointsForPassage(passage = {}, now = Date.now()) {
  const doc = parseClassicalStudyDocument(passage?.rawText || '', []);
  const sentences = doc.cleanProse
    .split(/[。！？\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4 && !/^【[甲乙丙丁材料一二三四五1-5]+】$/.test(s));

  const picked = [];
  const usedTerms = new Set();
  for (const sent of sentences) {
    for (const fw of CLASSICAL_FUNCTION_WORDS) {
      if (sent.includes(fw.word) && !usedTerms.has(fw.word)) {
        usedTerms.add(fw.word);
        picked.push({
          category: 'shici',
          term: fw.word,
          sentence: `${sent}。`,
          meaning: fw.tip,
          misconception: `结合语境辨明「${fw.word}」的逻辑方向与词义。`,
        });
        break;
      }
    }
    if (picked.length >= 3) break;
  }

  // 若正文中未命中虚词表，取首句前段作为核心句段考点
  if (!picked.length && sentences.length) {
    const s0 = sentences[0];
    picked.push({
      category: 'syntax',
      term: s0.slice(0, Math.min(6, s0.length)),
      sentence: `${s0}。`,
      meaning: '结合上下文直译本核心句段并落实关键词义。',
      misconception: '注意古今异义与省略主语。',
    });
  }

  const pid = passage?.id || `cl-${now.toString(36)}`;
  return picked.map((p, i) => ({
    id: `${pid}-auto-${now.toString(36)}-${i + 1}`,
    passageId: pid,
    passageTitle: passage?.title || '文言精读篇目',
    category: p.category,
    term: p.term,
    sentence: p.sentence,
    prompt: `请说出「${p.term}」在此句中的意思（或翻译）`,
    meaning: p.meaning,
    misconception: p.misconception,
    day0Done: false,
    round: 0,
    totalRounds: 4,
    startAt: now,
    nextDue: startOfDay(now),
    r2Failed: false,
    skippedRounds: [],
    history: [],
  }));
}

/**
 * 整篇一键「跳过自检，直接入 4 轮」：
 * - 若已有待自检字词（day0Done=false），逐条调用 `skipBlindSelfCheck()` 入 1/3/7/15 天 4 轮轨；
 * - 若本篇尚无手动收录字词，自动提取本篇真实核心考点写入 `classicalPoints` 并直接排入 4 轮轨；
 * - 绝不静默失效，始终返回明确统计结果。
 */
export async function enrollPassageDirectToFourRound(passage, existingPoints = [], now = Date.now()) {
  if (!passage || !passage.id) return { ok: false, count: 0, autoCreated: 0, reason: 'no-passage' };
  const pts = Array.isArray(existingPoints) ? existingPoints : [];
  let pending = pts.filter((p) => p && !p.day0Done);
  let autoCreated = 0;

  // 若用户尚未手动勾选任何字词，自动收录本篇默认核心考点
  if (pts.length === 0) {
    const autoPts = extractAutoCorePointsForPassage(passage, now);
    const addedIds = [];
    for (const ap of autoPts) {
      await db.put('classicalPoints', ap);
      addedIds.push(ap.id);
    }
    if (addedIds.length) {
      const latestPassage = (await db.get('passages', passage.id)) || passage;
      await db.put('passages', {
        ...latestPassage,
        pointIds: [...new Set([...(latestPassage.pointIds || []), ...addedIds])],
        updatedAt: now,
      });
    }
    pending = autoPts;
    autoCreated = autoPts.length;
  }

  const enrolled = [];
  for (const pt of pending) {
    const out = await skipBlindSelfCheck(pt.id, now);
    if (out) enrolled.push(out);
  }
  await syncPassageDay0Flag(passage.id, now);

  return {
    ok: enrolled.length > 0,
    count: enrolled.length,
    autoCreated,
    points: enrolled,
  };
}

/**
 * 将已入 4 轮的篇目重置/移出本轮排期（恢复为待盲测状态），
 * 写齐 `reviewUpdatedAt` 与 `clearedFields` 防云端回弹。
 */
export async function resetPassageEnrollment(passageId, now = Date.now()) {
  const pid = String(passageId || '').trim();
  if (!pid) return { ok: false, count: 0 };
  const allPts = await db.getAll('classicalPoints').catch(() => []);
  const mine = allPts.filter((p) => p && p.passageId === pid);
  for (const pt of mine) {
    const prevCleared = pt.clearedFields && typeof pt.clearedFields === 'object' ? pt.clearedFields : {};
    const next = {
      ...pt,
      day0Done: false,
      round: 0,
      inReview: false,
      reviewStatus: 'not_enrolled',
      nextDue: startOfDay(now),
      skippedBlind: false,
      r2Failed: false,
      skippedRounds: [],
      updatedAt: now,
      reviewUpdatedAt: now,
      clearedFields: {
        ...prevCleared,
        skippedBlind: now,
        r2Failed: now,
        skippedRounds: now,
        [SNAPSHOT_KEY]: now,
      },
    };
    delete next[SNAPSHOT_KEY];
    await db.put('classicalPoints', next);
  }
  await syncPassageDay0Flag(pid, now);
  return { ok: true, count: mine.length };
}

/* ---------------------- V1.5 文言智能切层、三项结构分析与白区核心考点筛选 ---------------------- */

const LAYER_PIVOT_RE = /^(?:然则|呜呼|虽然|若夫|是以|于是|既而|然而|故|乃|遂|夫|盖|且|然|及|后|今|彼|嗟夫|诚|若)/;

/** 将单段未分段的超长古文（>140字）按句号与转折枢纽智能切分为 3~4 个意群层次 */
export function splitLongClassicalIntoLayers(text, { minLen = 140, maxLayers = 4 } = {}) {
  const clean = String(text || '').trim();
  if (!clean || clean.length <= minLen) return clean ? [clean] : [];

  const rawSents = clean.match(/[^。！？]+[。！？]?/g) || [clean];
  const sents = rawSents.map((s) => s.trim()).filter(Boolean);
  if (sents.length <= 2) return [clean];

  const desired = clean.length >= 300 ? Math.min(4, maxLayers) : 3;
  const targetLen = Math.ceil(clean.length / desired);

  const layers = [];
  let buf = [];
  let bufLen = 0;

  for (let i = 0; i < sents.length; i++) {
    const s = sents[i];
    const remainSents = sents.length - i;
    const remainLayers = desired - layers.length;
    const isPivot = LAYER_PIVOT_RE.test(s);

    const shouldBreakHere =
      buf.length > 0 &&
      remainLayers > 1 &&
      remainSents >= remainLayers - 1 &&
      ((isPivot && bufLen >= Math.max(36, targetLen * 0.55)) || bufLen >= targetLen * 0.92);

    if (shouldBreakHere) {
      layers.push(buf.join(''));
      buf = [s];
      bufLen = s.length;
    } else {
      buf.push(s);
      bufLen += s.length;
    }
  }
  if (buf.length) {
    if (layers.length >= maxLayers && bufLen < 32) {
      layers[layers.length - 1] += buf.join('');
    } else {
      layers.push(buf.join(''));
    }
  }

  return layers.length ? layers : [clean];
}

/** 将清洗后的文言文档转为有序渲染块（眉标条 + 自然段/智能意群层），眉标条绝不占第 1 层 */
export function buildLayeredClassicalBlocks(parsedDoc, customLayers = null) {
  const blocks = Array.isArray(parsedDoc?.blocks) ? parsedDoc.blocks : [];
  if (Array.isArray(customLayers) && customLayers.length) {
    const banners = blocks.filter((b) => b.kind === 'banner');
    const out = [];
    if (banners.length) out.push(banners[0]);
    customLayers.forEach((txt, idx) => {
      const clean = String(txt || '').trim();
      if (clean) out.push({ kind: 'layer', layerIndex: idx, text: clean, autoSplit: false });
    });
    return out;
  }

  const proseBlocks = blocks.filter((b) => b.kind === 'prose');
  const out = [];
  let layerIdx = 0;
  for (const blk of blocks) {
    if (blk.kind === 'banner') {
      out.push(blk);
      continue;
    }
    const text = String(blk.text || '').trim();
    if (!text) continue;
    // 优先保留原书自然段；若单段超 140 字（尤其原书未分段长古文），智能切分为 3~4 个意群层
    if (text.length > 140 && (proseBlocks.length <= 2 || text.length > 210)) {
      const parts = splitLongClassicalIntoLayers(text);
      for (const p of parts) {
        out.push({ kind: 'layer', layerIndex: layerIdx++, text: p, autoSplit: parts.length > 1 });
      }
    } else {
      out.push({ kind: 'layer', layerIndex: layerIdx++, text, autoSplit: false });
    }
  }
  return out;
}

export function loadLayerCuts(storage) {
  const store = resolveStorage(storage);
  if (!store) return {};
  try {
    const parsed = JSON.parse(store.getItem(LAYER_CUTS_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLayerCuts(passageId, layers, storage) {
  const store = resolveStorage(storage);
  const pid = String(passageId || '').trim();
  if (!pid) return {};
  const all = loadLayerCuts(store);
  if (Array.isArray(layers) && layers.length) {
    all[pid] = layers.map((s) => String(s || '').trim()).filter(Boolean);
  } else {
    delete all[pid];
  }
  if (store) {
    try { store.setItem(LAYER_CUTS_KEY, JSON.stringify(all)); } catch { /* ignore */ }
  }
  if (!storage) {
    bus.emit('chineseStudy:changed', { kind: 'layerCuts', passageId: pid });
    bus.emit('db:changed', { storeName: 'classicalLayerCuts' });
  }
  return all;
}

export function writeLayerCutsMap(map, storage, { silent = false } = {}) {
  const store = resolveStorage(storage);
  const clean = map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  if (store) {
    try { store.setItem(LAYER_CUTS_KEY, JSON.stringify(clean)); } catch { /* ignore */ }
  }
  if (!silent && !storage) {
    bus.emit('chineseStudy:changed', { kind: 'layerCuts' });
    bus.emit('db:changed', { storeName: 'classicalLayerCuts' });
  }
  return clean;
}

export function loadLayerAnalyses(storage) {
  const store = resolveStorage(storage);
  if (!store) return {};
  try {
    const parsed = JSON.parse(store.getItem(LAYER_ANALYSIS_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLayerAnalysis(passageId, layerIdx, analysis, storage, now = Date.now()) {
  const store = resolveStorage(storage);
  const pid = String(passageId || '').trim();
  if (!pid) return {};
  const all = loadLayerAnalyses(store);
  const key = `${pid}#l${layerIdx}`;
  all[key] = {
    core: String(analysis?.core || '').trim(),
    method: String(analysis?.method || '').trim(),
    role: String(analysis?.role || '').trim(),
    updatedAt: now,
  };
  if (store) {
    try { store.setItem(LAYER_ANALYSIS_KEY, JSON.stringify(all)); } catch { /* ignore */ }
  }
  if (!storage) {
    bus.emit('chineseStudy:changed', { kind: 'layerAnalyses', passageId: pid });
    bus.emit('db:changed', { storeName: 'classicalLayerAnalyses' });
  }
  return all;
}

export function writeLayerAnalysesMap(map, storage, { silent = false } = {}) {
  const store = resolveStorage(storage);
  const clean = map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  if (store) {
    try { store.setItem(LAYER_ANALYSIS_KEY, JSON.stringify(clean)); } catch { /* ignore */ }
  }
  if (!silent && !storage) {
    bus.emit('chineseStudy:changed', { kind: 'layerAnalyses' });
    bus.emit('db:changed', { storeName: 'classicalLayerAnalyses' });
  }
  return clean;
}

/** 手动拆层时同步平移该篇后续层次的自定义三项结构分析，防止下标错位丢注 */
export function shiftLayerAnalysesOnSplit(passageId, splitIdx, totalBefore, storage) {
  const store = resolveStorage(storage);
  const pid = String(passageId || '').trim();
  if (!pid) return {};
  const all = loadLayerAnalyses(store);
  const next = { ...all };
  const prefix = `${pid}#l`;
  for (const k of Object.keys(next)) {
    if (k.startsWith(prefix)) delete next[k];
  }
  for (let i = 0; i < Math.max(0, Number(totalBefore) || 0); i++) {
    const oldVal = all[`${prefix}${i}`];
    if (!oldVal) continue;
    if (i <= splitIdx) next[`${prefix}${i}`] = oldVal;
    else next[`${prefix}${i + 1}`] = oldVal;
  }
  return writeLayerAnalysesMap(next, storage);
}

/** 手动合并到上一层时同步平移该篇后续层次的自定义三项结构分析 */
export function shiftLayerAnalysesOnMerge(passageId, mergeIdx, totalBefore, storage) {
  const store = resolveStorage(storage);
  const pid = String(passageId || '').trim();
  if (!pid || mergeIdx <= 0) return loadLayerAnalyses(store);
  const all = loadLayerAnalyses(store);
  const next = { ...all };
  const prefix = `${pid}#l`;
  for (const k of Object.keys(next)) {
    if (k.startsWith(prefix)) delete next[k];
  }
  for (let i = 0; i < Math.max(0, Number(totalBefore) || 0); i++) {
    const oldVal = all[`${prefix}${i}`];
    if (!oldVal) continue;
    if (i < mergeIdx) {
      next[`${prefix}${i}`] = oldVal;
    } else if (i === mergeIdx) {
      const prev = next[`${prefix}${mergeIdx - 1}`];
      if (!prev) next[`${prefix}${mergeIdx - 1}`] = oldVal;
    } else {
      next[`${prefix}${i - 1}`] = oldVal;
    }
  }
  return writeLayerAnalysesMap(next, storage);
}

/** 持久化文言文「白区过滤筛考点」抽屉的逐篇勾选结果（区分「从未保存」与「主动全不选 []」） */
export function loadWhiteZoneSelections(storage) {
  const store = resolveStorage(storage);
  if (!store) return {};
  try {
    const parsed = JSON.parse(store.getItem(WHITE_ZONE_SELECTIONS_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveWhiteZoneSelection(passageId, terms, storage) {
  const store = resolveStorage(storage);
  const pid = String(passageId || '').trim();
  if (!pid) return {};
  const all = loadWhiteZoneSelections(store);
  const cleanTerms = Array.from(new Set((Array.isArray(terms) ? terms : [...(terms || [])]).map((t) => String(t || '').trim()).filter(Boolean)));
  all[pid] = cleanTerms;
  if (store) {
    try { store.setItem(WHITE_ZONE_SELECTIONS_KEY, JSON.stringify(all)); } catch { /* ignore */ }
  }
  if (!storage) {
    bus.emit('chineseStudy:changed', { kind: 'whiteZone', passageId: pid });
    bus.emit('db:changed', { storeName: 'classicalWhiteZoneSelections' });
  }
  return all;
}

export function writeWhiteZoneSelections(map, storage, { silent = false } = {}) {
  const store = resolveStorage(storage);
  const clean = map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  if (store) {
    try { store.setItem(WHITE_ZONE_SELECTIONS_KEY, JSON.stringify(clean)); } catch { /* ignore */ }
  }
  if (!silent && !storage) {
    bus.emit('chineseStudy:changed', { kind: 'whiteZone' });
    bus.emit('db:changed', { storeName: 'classicalWhiteZoneSelections' });
  }
  return clean;
}

/** 识别本层内的核心句与转折句（用于左文浅绿/浅蓝底纹高亮，杜绝满屏红线字词轰炸） */
export function classifyLayerSentences(layerText) {
  const sents = (String(layerText || '').match(/[^。！？]+[。！？]?/g) || [String(layerText || '')])
    .map((s) => s.trim())
    .filter(Boolean);
  return sents.map((text, idx) => {
    const isTransition = LAYER_PIVOT_RE.test(text) || /(?:然则|虽然|但是|然而|于是|故|遂|乃|是以|岂|况)/.test(text);
    const isCore =
      idx === 0 ||
      /(?:者，.*也|莫如|非.*也|之道|之本|可见|不可不|是以)/.test(text) ||
      (idx === sents.length - 1 && sents.length >= 2 && /[！？]$/.test(text));
    const kind = isTransition && idx > 0 ? 'transition' : (isCore ? 'core' : 'normal');
    return { index: idx, text, kind };
  });
}

/** 为任意文言意群层生成可编辑的三项结构分析：本层核心 / 推进方式 / 结构作用 */
export function deriveLayerStructureAnalysis(layerText, idx, total, preset = null, saved = null) {
  if (saved && (saved.core || saved.method || saved.role)) {
    return {
      core: saved.core || '',
      method: saved.method || '',
      role: saved.role || '',
    };
  }
  if (preset && (preset.core || preset.method || preset.role)) {
    return {
      core: preset.core || '',
      method: preset.method || '',
      role: preset.role || '',
    };
  }

  const sents = classifyLayerSentences(layerText);
  const leadSent = sents[0]?.text || String(layerText || '').slice(0, 26);
  const transSents = sents.filter((s) => s.kind === 'transition');
  const pivots = [];
  for (const fw of CLASSICAL_FUNCTION_WORDS) {
    if (String(layerText || '').includes(fw.word)) {
      pivots.push(`「${fw.word}」（${fw.role}）`);
      if (pivots.length >= 2) break;
    }
  }

  const core = `起句锚定：「${leadSent.slice(0, 28)}${leadSent.length > 28 ? '…' : ''}」`;
  let method = '按事件/事理顺序直陈展开';
  if (pivots.length) {
    method = `借枢纽词 ${pivots.join('、')} 推进转折或因果`;
  } else if (/[？?]/.test(layerText)) {
    method = '设问或反问推进，以问带议';
  } else if (transSents.length) {
    method = '先叙事/铺垫，后转折点题';
  }

  let role = '承上启下，展开中段事实与论据';
  if (idx === 0) role = '开篇定调，引出核心人物/事件或中心论点';
  else if (idx === total - 1 && total > 1) role = '收束全篇，归结主旨或借古讽今';

  return { core, method, role };
}

/* ---------------------- 白区过滤 + 高价值核心考点词典（5~8 条） ---------------------- */

const WHITE_ZONE_OFFICIAL_RE = /^(?:太守|刺史|尚书|侍郎|御史|将军|丞相|大夫|县令|博士|太尉|司徒|司马|令尹|主簿|参军|学士|节度使|都督|太傅|少师|国相|诸侯|天子|皇帝|单于)$/;
const WHITE_ZONE_PLACE_RE = /^[\u4e00-\u9fff]{1,2}(?:州|郡|县|山|水|川|城|关|泽|阳|阴|国|都|道|镇|村)$/;
const WHITE_ZONE_PERSON_RE = /^(?:[公王帝侯伯子男]|[\u4e00-\u9fff](?:公|王|帝|侯|氏|君|子|生))$/;
const WHITE_ZONE_SHALLOW_SET = new Set([
  '今天', '明日', '昨日', '众人', '左右', '天下', '百姓', '大臣', '自己', '如此',
  '以为', '不能', '不可', '不知', '于是', '所以', '因此', '可以', '何如', '非常',
  '大喜', '大怒', '大惊', '闻之', '见之', '言之', '谓曰', '对曰', '问曰',
]);

const HIGH_VALUE_CLASSICAL_LEXICON = [
  { term: '率', category: 'shici', meaning: '全都、一概 / 遵循、带领（易误作概率）', misconception: '考场高频副词义「全都」，勿按现代义直译。' },
  { term: '弊', category: 'shici', meaning: '困顿、衰败 / 弊端', misconception: '常作动词「受困/受损」，非单纯名词「弊病」。' },
  { term: '固', category: 'shici', meaning: '本来、固然 / 顽固、坚固', misconception: '议论文中多作副词「本来/诚然」，表让步前提。' },
  { term: '厥', category: 'shici', meaning: '其、他的（代词）', misconception: '文言常见领属代词，等价于「其」。' },
  { term: '暴', category: 'shici', meaning: '冒着、暴露（读 pù）/ 急骤、凶暴', misconception: '「暴霜露」中意为「冒着」，易误读误译为残暴。' },
  { term: '弥', category: 'shici', meaning: '更加、越发 / 满、遍', misconception: '「奉之弥繁」中作副词「更加」。' },
  { term: '判', category: 'shici', meaning: '决定、分明 / 区分', misconception: '「胜负之数……已判矣」中意为「决定、分清」。' },
  { term: '殆', category: 'shici', meaning: '大概、恐怕 / 危险、疲惫', misconception: '表推测副词「大概」与形容词「危险」需辨语境。' },
  { term: '苟', category: 'shici', meaning: '如果、假使 / 苟且、姑且', misconception: '句首常作假设连词「如果」，并非一律译作苟且。' },
  { term: '泊', category: 'shici', meaning: '等到（读 jì，同「洎」） / 停船', misconception: '注意「洎」作时间介词「等到」。' },
  { term: '洎', category: 'shici', meaning: '等到、及至', misconception: '高频时间节点词，标志情节或朝代转折。' },
  { term: '诛', category: 'shici', meaning: '责罚、杀戮 / 讨伐', misconception: '有时仅表「责备」，不一定是处死。' },
  { term: '却', category: 'shici', meaning: '击退、使……退却 / 推辞', misconception: '「却匈奴」「连却之」中常带使动义「使退却」。' },
  { term: '速', category: 'shici', meaning: '招致 / 迅速', misconception: '「始速祸焉」中为动词「招致」，考场必考古今异义。' },
  { term: '谢', category: 'shici', meaning: '道歉 / 辞别 / 告诉 / 推辞', misconception: '极少译为「感谢」，考场优先排查道歉/辞别/告诉。' },
  { term: '私', category: 'shici', meaning: '偏爱 / 私下', misconception: '「私我也」中为动词「偏爱」。' },
  { term: '走', category: 'shici', meaning: '跑、逃跑', misconception: '古义为「奔跑/逃跑」，非现代「步行」。' },
  { term: '去', category: 'shici', meaning: '离开 / 距离 / 除掉', misconception: '古义多为「离开某地」，与今义「前往」方向相反。' },
  { term: '顾', category: 'shici', meaning: '回头看 / 拜访 / 反而、只是', misconception: '转折副词义「反而/只是」极易漏译。' },
  { term: '假', category: 'shici', meaning: '借助、凭借 / 借给 / 宽容', misconception: '「假舆马者」意为「借助」，非虚假。' },
  { term: '致', category: 'shici', meaning: '招致、送达 / 表达 / 极、尽', misconception: '「致千里」为「到达」，「致士」为「招纳」。' },
  { term: '属', category: 'shici', meaning: '嘱托（zhǔ）/ 撰写 / 类、辈', misconception: '多音多义字，需辨「嘱托」「连接」「同伙」。' },
  { term: '度', category: 'shici', meaning: '揣测、估量（duó）/ 法度、限度', misconception: '作动词多读 duó，意为「估量/考虑」。' },
  { term: '微', category: 'shici', meaning: '如果没有 / 暗中、微服 / 衰微', misconception: '句首「微斯人」作假设否定「如果没有」。' },
  { term: '相', category: 'shici', meaning: '偏指一方 / 辅佐 / 观察', misconception: '「相」常偏指动作承受者（我/你/他），未必表互相。' },
  { term: '兵', category: 'shici', meaning: '兵器 / 军队 / 战争', misconception: '先秦两汉文献优先考虑「兵器」，再考虑「军队」。' },
  { term: '亡', category: 'shici', meaning: '逃跑 / 灭亡 / 通「无」', misconception: '「亡去」为逃跑，勿一律译作死亡。' },
  { term: '治', category: 'shici', meaning: '治理 / 社会安定 / 惩处', misconception: '形容词义「安定太平」（与「乱」相对）常考。' },
  { term: '数', category: 'shici', meaning: '命运、天数 / 屡次（shuò）/ 责备（shǔ）', misconception: '「胜负之数」意为「命运/定数」，非数字。' },
  { term: '面刺', category: 'huoyong', meaning: '名词作状语：当面指责', misconception: '「面」非主语，是状语「当面」。' },
  { term: '日削月割', category: 'huoyong', meaning: '名词作状语：一天天地削减、一月月地割让', misconception: '「日」「月」均作时间频率状语。' },
  { term: '礼贤', category: 'huoyong', meaning: '名词作动词：礼待贤才', misconception: '「礼」带宾语时活用为动词「礼遇」。' },
  { term: '义不赂秦', category: 'huoyong', meaning: '名词作动词：坚守道义不贿赂秦国', misconception: '「义」在此处活用为动词「恪守大义」。' },
  { term: '然则', category: 'syntax', meaning: '既然如此，那么……（逻辑推论枢纽）', misconception: '两个单音词连用，标志从论据推向结论。' },
  { term: '是以', category: 'syntax', meaning: '因此、所以（介宾倒装「以是」）', misconception: '固定因果倒装结构，译准前后因果方向。' },
  { term: '为……所', category: 'syntax', meaning: '被……所……（典型被动句式）', misconception: '主语是动作承受者，防主被动颠倒。' },
  { term: '者，……也', category: 'syntax', meaning: '判断句式：……的原因在于…… / ……是……', misconception: '须点明判断或因果关系，不可生硬直译。' },
];

export function isWhiteZoneTerm(term) {
  const t = String(term || '').trim();
  if (!t) return true;
  if (WHITE_ZONE_SHALLOW_SET.has(t)) return true;
  if (WHITE_ZONE_OFFICIAL_RE.test(t)) return true;
  if (WHITE_ZONE_PLACE_RE.test(t)) return true;
  if (WHITE_ZONE_PERSON_RE.test(t)) return true;
  return false;
}

/**
 * 白区过滤核心考点提取：
 * 过滤人名/地名/官职与浅白词，优先保留已有非白区考点，再从正文匹配高价值高频实词/活用/句式，输出 5~8 个高价值考点。
 */
export function filterClassicalWhiteZoneCorePoints(rawOrCleanText, existingPoints = [], { minCount = 5, maxCount = 8 } = {}) {
  const doc = parseClassicalStudyDocument(rawOrCleanText, existingPoints);
  const prose = doc.cleanProse || String(rawOrCleanText || '').trim();
  const sents = prose
    .split(/(?<=[。！？])|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);

  const result = [];
  const seen = new Set();

  // 1. 保留已录入的非白区考点
  for (const pt of Array.isArray(existingPoints) ? existingPoints : []) {
    const term = String(pt?.term || '').trim();
    if (!term || seen.has(term) || isWhiteZoneTerm(term)) continue;
    seen.add(term);
    result.push({
      id: pt.id || `wz-ex-${result.length + 1}`,
      term,
      category: pt.category || 'shici',
      sentence: pt.sentence || sents.find((s) => s.includes(term)) || '',
      meaning: pt.meaning || '结合语境落实准确词义',
      misconception: pt.misconception || '',
      alreadyEnrolled: true,
      pointId: pt.id || '',
    });
    if (result.length >= maxCount) return result;
  }

  // 2. 从高价值古文考点词典扫描正文（精准锚定原句）
  for (const item of HIGH_VALUE_CLASSICAL_LEXICON) {
    if (seen.has(item.term)) continue;
    if (item.term.includes('……')) {
      const parts = item.term.split('……');
      const hitSent = sents.find((s) => {
        const p0 = s.indexOf(parts[0]);
        return p0 >= 0 && s.indexOf(parts[1], p0 + parts[0].length) > p0;
      });
      if (hitSent) {
        seen.add(item.term);
        result.push({
          id: `wz-lex-${result.length + 1}`,
          term: item.term,
          category: item.category,
          sentence: hitSent,
          meaning: item.meaning,
          misconception: item.misconception,
          alreadyEnrolled: false,
        });
      }
    } else {
      const hitSent = sents.find((s) => s.includes(item.term));
      if (hitSent && !isWhiteZoneTerm(item.term)) {
        seen.add(item.term);
        result.push({
          id: `wz-lex-${result.length + 1}`,
          term: item.term,
          category: item.category,
          sentence: hitSent,
          meaning: item.meaning,
          misconception: item.misconception,
          alreadyEnrolled: false,
        });
      }
    }
    if (result.length >= maxCount) return result;
  }

  // 3. 若不足 minCount，补充正文真实出现的虚词枢纽与特殊句式
  for (const fw of CLASSICAL_FUNCTION_WORDS) {
    if (result.length >= minCount) break;
    if (seen.has(fw.word) || isWhiteZoneTerm(fw.word)) continue;
    const hitSent = sents.find((s) => s.includes(fw.word));
    if (hitSent) {
      seen.add(fw.word);
      result.push({
        id: `wz-fw-${result.length + 1}`,
        term: fw.word,
        category: 'syntax',
        sentence: hitSent,
        meaning: fw.tip,
        misconception: `结合语境辨析「${fw.word}」的逻辑方向（${fw.role}）。`,
        alreadyEnrolled: false,
      });
    }
  }

  for (const pr of PATTERN_RULES) {
    if (result.length >= minCount) break;
    const hitSent = sents.find((s) => pr.re.test(s));
    if (hitSent) {
      const m = hitSent.match(pr.re);
      const term = (m?.[0] || pr.name).trim().slice(0, 12);
      if (term && !seen.has(term)) {
        seen.add(term);
        result.push({
          id: `wz-pat-${result.length + 1}`,
          term,
          category: 'syntax',
          sentence: hitSent,
          meaning: `${pr.name}：${pr.tip}`,
          misconception: pr.tip,
          alreadyEnrolled: false,
        });
      }
    }
  }

  return result.slice(0, maxCount);
}

/* ---------------------- V1.5 现代文全文精读引擎（左文 58% 右注 42%） ---------------------- */

export const DEFAULT_MODERN_ESSAY = Object.freeze({
  id: 'modern-demo-autumn-lane',
  title: '《故都的秋》（精读示范节选）',
  source: '郁达夫 · 散文经典精读',
  rawText: [
    '秋天，无论在什么地方的秋天，总是好的；可是啊，北国的秋，却特别地来得清，来得静，来得悲凉。我的不远千里，要从杭州赶上青岛，更要从青岛赶上北平来的理由，也不过想饱尝一尝这“秋”，这故都的秋味。',
    '在南方每年到了秋天，总要想起陶然亭的芦花，钓鱼台的柳影，西山的虫唱，玉泉的夜月，潭柘寺的钟声。在北平即使不出门去吧，就是在皇城人海之中，租人家一椽破屋来住着，早晨起来，泡一碗浓茶，向院子一坐，你也能看得到很高很高的碧绿的天色，听得到青天下驯鸽的飞声。',
    '从槐树叶底，朝东细数着一丝一丝漏下来的日光，或在破壁腰中，静对着像喇叭似的牵牛花的蓝朵，自然而然地也能够感觉到十分的秋意。说到了牵牛花，我以为以蓝色或白色者为佳，紫黑色次之，淡红色最下。最好，还要在牵牛花底，叫长着几根疏疏落落的尖细且长的秋草，使作陪衬。',
    '北国的槐树，也是一种能使人联想起秋来的点缀。像花而又不是花的那一种落蕊，早晨起来，会铺得满地。脚踏上去，声音也没有，气味也没有，只能感出一点点极微细极柔软的触觉。扫街的在树影下一阵扫后，灰土上留下来的一条条扫帚的丝纹，看起来既觉得细腻，又觉得清闲，潜意识下并且还觉得有点儿落寞，古人所说的梧桐一叶而天下知秋的遥想，大约也就在这些深沉的地方。',
  ].join('\n\n'),
  annotations: [
    {
      id: 'mod-ann-demo-1',
      quote: '租人家一椽破屋来住着，早晨起来，泡一碗浓茶，向院子一坐',
      kind: 'anomaly',
      anomalyCode: 'R2',
      plainRewrite: '在北平找一间便宜的小屋住下，早上起来喝茶晒太阳。',
      comment: '「一椽破屋」不嫌其陋，反与「浓茶」「碧绿的天色」并置，以清贫物象反衬闲适自足的故都审美趣味，平话替换后会瞬间丢失文人雅趣与反差张力。',
    },
    {
      id: 'mod-ann-demo-2',
      quote: '脚踏上去，声音也没有，气味也没有，只能感出一点点极微细极柔软的触觉。',
      kind: 'gem',
      anomalyCode: 'R5',
      plainRewrite: '踩在落下来的槐树花蕊上，很安静也很软。',
      comment: '先连续否定听觉与嗅觉（「声音也没有，气味也没有」），把全部感官收束到「极微细极柔软的触觉」上，静谧到近乎停滞，正是北国之秋「清、静、悲凉」的质感写照。',
    },
  ],
});

export function loadModernEssays(storage) {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const parsed = JSON.parse(store.getItem(MODERN_ESSAYS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((e) => e && typeof e === 'object' && e.id) : [];
  } catch {
    return [];
  }
}

export function saveModernEssays(essays, storage, { silent = false } = {}) {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    store.setItem(MODERN_ESSAYS_KEY, JSON.stringify(Array.isArray(essays) ? essays : []));
    if (!silent && !storage) {
      bus.emit('chineseStudy:changed', { kind: 'modernEssays' });
      bus.emit('db:changed', { storeName: 'modernEssays' });
    }
    return true;
  } catch {
    return false;
  }
}

export function ensureDefaultModernEssay(storage) {
  const list = loadModernEssays(storage);
  if (list.length) return list;
  const now = Date.now();
  const essay = {
    ...DEFAULT_MODERN_ESSAY,
    paragraphs: DEFAULT_MODERN_ESSAY.rawText.split(/\n+/).map((s) => s.trim()).filter(Boolean),
    annotations: DEFAULT_MODERN_ESSAY.annotations.map((a) => ({ ...a, createdAt: now })),
    createdAt: now,
    updatedAt: now,
  };
  // 现代文已彻底取消 7 天复习机制，示范篇目不再推送任何条目至 pauseNotes 复习队列
  const seeded = [essay];
  saveModernEssays(seeded, storage, { silent: true });
  return seeded;
}

export function createModernEssay({ title = '', source = '', rawText = '', annotations = [] } = {}, now = Date.now()) {
  const cleanRaw = cleanRawClassicalText(rawText);
  const paragraphs = cleanRaw
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const cleanTitle = String(title || '').trim() || (paragraphs[0] ? paragraphs[0].slice(0, 16) : '未命名现代文精读');
  const normAnns = (Array.isArray(annotations) ? annotations : [])
    .map((a, idx) => ({
      id: a.id || `mann-${now.toString(36)}-${idx + 1}`,
      quote: String(a.quote || '').trim(),
      kind: a.kind === 'anomaly' ? 'anomaly' : 'gem',
      anomalyCode: READING_ANOMALIES.some((r) => r.code === a.anomalyCode) ? a.anomalyCode : '',
      plainRewrite: String(a.plainRewrite || '').trim(),
      comment: String(a.comment || '').trim(),
      createdAt: a.createdAt || now,
    }))
    .filter((a) => a.quote);

  return {
    id: `modern-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: cleanTitle,
    source: String(source || '').trim() || '现代文精读',
    rawText: paragraphs.join('\n\n'),
    paragraphs,
    annotations: normAnns,
    createdAt: now,
    updatedAt: now,
  };
}

export function upsertModernEssay(essay, storage) {
  const list = loadModernEssays(storage);
  const idx = list.findIndex((e) => e.id === essay.id);
  const next = idx >= 0 ? list.map((e, i) => (i === idx ? essay : e)) : [essay, ...list];
  saveModernEssays(next, storage);
  return next;
}

/**
 * 现代文已彻底脱离 7 天复习：保留此导出仅为兼容历史调用方。
 * 旧的 reviewIn7Days / pauseNoteId / restoredAt 字段一律静默忽略，不新增、不改写、不删除任何 pauseNotes，
 * 原有批注与【平话还原】内容始终完整保留。
 */
export function syncModernAnnotationToPauseNotes() {
  return '';
}

/** 显式完成一条现代文 7 天还原复盘（持久化 stage='restored'，防止到期提醒卡死不消） */
export function completeModernNoteReview(noteId, { plainRewrite = '', loss = '', anomalyCode = '' } = {}, storage, now = Date.now()) {
  const notes = loadPauseNotes(storage);
  const idx = notes.findIndex((n) => n && n.id === noteId);
  if (idx < 0) return null;
  const prev = notes[idx];
  const updated = {
    ...prev,
    plainRewrite: String(plainRewrite || prev.plainRewrite || '').trim(),
    loss: String(loss || prev.loss || '').trim(),
    anomalyCode: READING_ANOMALIES.some((a) => a.code === anomalyCode) ? anomalyCode : (prev.anomalyCode || null),
    stage: 'restored',
    restoredAt: now,
    updatedAt: now,
  };
  notes[idx] = updated;
  savePauseNotes(notes, storage);
  return updated;
}

/** 本地启发式初筛现代文「反常识 / 妙句」（无 API Key 时立即可用） */
export function suggestModernHighlightsLocal(rawText, limit = 4) {
  const clean = cleanRawClassicalText(rawText);
  const sents = (clean.match(/[^。！？\n]+[。！？]/g) || [])
    .map((s) => s.trim())
    .filter((s) => s.length >= 14 && s.length <= 95);

  const scored = [];
  for (const s of sents) {
    let score = 0;
    let kind = 'gem';
    let hint = '';
    if (/(?:却|偏偏|反而|竟然|居然|明明|本该|然而|不是.*而是|既.*又)/.test(s)) {
      score += 3;
      kind = 'anomaly';
      hint = '句内存在语义转折或情绪反差，适合用「平话还原」体会张力。';
    }
    if (/(?:像|仿佛|宛如|似的|一样|似乎)/.test(s)) {
      score += 2;
      hint = hint || '运用了形象比喻或通感描摹，可对照直白平话体会质感落差。';
    }
    if (/(?:没有.*没有|一点点|微微|寂静|落寞|沉重|刺眼|滚烫|冰冷)/.test(s)) {
      score += 2;
      hint = hint || '感官细节极度克制而精准，值得标注体会节奏与留白。';
    }
    if (score >= 2) {
      scored.push({ quote: s, kind, score, comment: hint, plainRewrite: '' });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const out = scored.slice(0, limit);
  if (!out.length && sents.length) {
    return sents.slice(0, Math.min(2, sents.length)).map((s) => ({
      quote: s,
      kind: 'gem',
      comment: '可尝试把本句改写成平白大白话，观察原文丢失了哪些情绪或细节。',
      plainRewrite: '',
    }));
  }
  return out;
}

export function buildModernPreScreenPrompt(rawText) {
  return [
    '你是高中现代文精读导师（擅长孙绍振还原法）。请从下面文章中挑出 3~5 句最有精读价值的「反常识句」或「妙句」，严格只输出 JSON 数组（不要 Markdown 围栏）：',
    '[{"quote":"原文精确摘句（必须逐字出自原文）","kind":"anomaly 或 gem","anomalyCode":"R1~R9 之一","plainRewrite":"刻意改写成的平白大白话","comment":"对比平话与原文的表达落差（2句以内）"}]',
    '\n文章正文：\n' + String(rawText || '').slice(0, 3500),
  ].join('\n');
}

/* ---------------------- V1.6 文言文 6 大论证母模 + 同结构照骨对比 + 论证流程图 ---------------------- */

export const CLASSICAL_STRUCTURE_MODELS = Object.freeze([
  Object.freeze({
    key: 'M1_refute_build',
    index: 1,
    label: '1. 立靶驳谬 · 破立结合',
    shortLabel: '立靶驳谬 · 破立结合',
    tags: ['【破】立靶破谬', '【立】亮明中心', '【证】双线分证', '【结】收束点题', '【讽】借古讽今'],
    hint: '先驳斥表面误区，再提出核心真因，以正反/分线史例坐实并收束讽今。',
  }),
  Object.freeze({
    key: 'M2_history_proof',
    index: 2,
    label: '2. 史例证道',
    shortLabel: '史例证道',
    tags: ['【起】提史立意', '【叙】举史作例', '【议】析因论道', '【结】鉴史明理'],
    hint: '借历史成败人物或朝代兴亡，提炼普遍治国与处世规律。',
  }),
  Object.freeze({
    key: 'M3_event_allegory',
    index: 3,
    label: '3. 借事寓理',
    shortLabel: '借事寓理',
    tags: ['【叙】记一事一物', '【转】由事生发', '【理】点破深意', '【结】余韵收束'],
    hint: '以具体小事或寓言切入，由小见大引申出深刻哲理。',
  }),
  Object.freeze({
    key: 'M4_contrast',
    index: 4,
    label: '4. 正反对照',
    shortLabel: '正反对照',
    tags: ['【正】正面立标', '【反】反面映衬', '【辨】优劣对照', '【结】归结取舍'],
    hint: '通篇或中段以正反两面人物、做法或结果鲜明对照，凸显是非利弊。',
  }),
  Object.freeze({
    key: 'M5_progressive',
    index: 5,
    label: '5. 层进归因',
    shortLabel: '层进归因',
    tags: ['【象】表层现象', '【析】逐层剥茧', '【根】深层根因', '【策】对症立言'],
    hint: '由浅入深、层层递进剖析因果链条，直指问题最深根源。',
  }),
  Object.freeze({
    key: 'M6_parallel',
    index: 6,
    label: '6. 分维并列',
    shortLabel: '分维并列',
    tags: ['【总】总纲立论', '【分一】维度一', '【分二】维度二', '【合】收束合论'],
    hint: '围绕同一中心从多个并列维度依次展开论述，结构工整严密。',
  }),
  Object.freeze({
    key: 'M7_narrative',
    index: 7,
    label: '叙事/写景',
    shortLabel: '叙事/写景',
    tags: ['【起】背景入笔', '【承】景事铺展', '【转】情志生发', '【合】抒怀收束'],
    hint: '以人物传记叙事或山水游记写景为主线，寓情于景或借事写人。',
  }),
]);

export const CLASSICAL_STRUCTURE_MAP = Object.freeze(
  Object.fromEntries(CLASSICAL_STRUCTURE_MODELS.map((m) => [m.key, m]))
);

/** 根据篇目标题、显式字段与清洗正文，运行时判定所属论证母模（6 大母模 + 叙事/写景） */
export function inferClassicalStructureModel(passage = {}) {
  const explicit = String(passage?.structureModel || passage?.archetypeKey || '').trim();
  if (explicit && CLASSICAL_STRUCTURE_MAP[explicit]) return CLASSICAL_STRUCTURE_MAP[explicit];
  const byLabel = CLASSICAL_STRUCTURE_MODELS.find(
    (m) => explicit && (m.label.includes(explicit) || m.shortLabel.includes(explicit))
  );
  if (byLabel) return byLabel;

  const title = String(passage?.title || '');
  const text = `${title} ${passage?.thesis || ''} ${passage?.summary || ''} ${passage?.rawText || ''}`;

  if (/六国论|非.*也.*弊在|或曰.*曰|破谬|驳/.test(text)) return CLASSICAL_STRUCTURE_MAP.M1_refute_build;
  if (/过秦论|阿房宫赋|史记|资治通鉴|前出师表|兴亡|始皇|汉高祖|论史/.test(text)) return CLASSICAL_STRUCTURE_MAP.M2_history_proof;
  if (/种树郭橐驼|捕蛇者说|马说|石钟山记|游褒禅山记|寓|驼|说$/.test(text)) return CLASSICAL_STRUCTURE_MAP.M3_event_allegory;
  if (/师说|劝学|邹忌|对比|古之圣人.*今之众人|正反/.test(text)) return CLASSICAL_STRUCTURE_MAP.M4_contrast;
  if (/谏太宗十思疏|答司马谏议书|原君|然则.*是以|层进|归因/.test(text)) return CLASSICAL_STRUCTURE_MAP.M5_progressive;
  if (/滕王阁|兰亭|赤壁赋|醉翁亭|岳阳楼|项脊轩|陈情表|世家|列传|游记|亭记/.test(text)) return CLASSICAL_STRUCTURE_MAP.M7_narrative;
  if (/其一.*其二|一曰.*二曰|并列/.test(text)) return CLASSICAL_STRUCTURE_MAP.M6_parallel;
  return CLASSICAL_STRUCTURE_MAP.M2_history_proof;
}

/**
 * 运行时清洗文言文标题（不改动 JSON 原文件）：
 * 彻底去掉「（题组4、题组5）」「题组4」「题组5」「高考文言文模考题组」及多余合集罗列后缀，
 * 将多则节选精简为首篇核心名或 14 字以内的简短篇名。
 */
export function cleanClassicalDisplayTitle(rawTitle, { maxLen = 14 } = {}) {
  let s = String(rawTitle || '').replace(/<!--[\s\S]*?-->/g, '').replace(/^#{1,6}\s*/, '').trim();
  if (!s) return '文言文精读';

  // 1. 清除括号内包含题组 / 模考 / 合集 / 页码等考卷元信息的冗余标注
  s = s.replace(/[（(【\[][^）)\]】]*(?:题组|模考|模拟|真题|合集|汇编|选编|联考|专题|精练|强化|基础|进阶|第\s*\d+\s*页|P\d+)[^）)\]】]*[）)\]】]/gi, '');

  // 2. 清除独立的「高考文言文模考题组」「题组4、题组5」「题组4」等前缀/后缀
  s = s
    .replace(/(?:高考)?文言文(?:模考|模拟|真题|阅读|专项)?题组\s*[一二三四五六七八九十\d]*/gi, '')
    .replace(/(?:基础|进阶|专项|模拟|模考)?题组\s*[一二三四五六七八九十\d]+(?:\s*[、,，/与及\-~～]\s*(?:题组\s*)?[一二三四五六七八九十\d]+)*/gi, '')
    .replace(/第\s*\d+(?:\s*[-~～]\s*\d+)?\s*页/g, '')
    .replace(/(?:多则|双则|群文)?(?:对比阅读|联读|阅读)?(?:合集|汇编|选编|题组)/g, '')
    .replace(/等\s*[多二三四五\d]*\s*[则篇](?:节选|选段|合集)?/g, '');

  // 3. 清理残留分隔符
  s = s.replace(/^[\s·•—–\-:：、,，/|+]+|[\s·•—–\-:：、,，/|+]+$/g, '').replace(/\s{2,}/g, ' ').trim();

  // 4. 多篇合集罗列精简为首篇核心名（无论总长度是否超过 14 字，遇到 `/`、`、`、`；`、`|` 均取首篇核心名）
  const bookMatches = s.match(/《[^》]+》/g);
  if (bookMatches && bookMatches.length >= 2) {
    s = bookMatches[0];
  } else if (/(?:\/|、|；|;|\|)/.test(s)) {
    const firstPart = s
      .split(/\s*(?:\/|、|；|;|\|)\s*/)
      .map((x) => x.trim())
      .filter((x) => x.length >= 2)[0];
    if (firstPart && firstPart.length >= 2) s = firstPart;
  } else if (s.length > maxLen) {
    const firstPart = s
      .split(/\s*(?:与|及)\s*/)
      .map((x) => x.trim())
      .filter((x) => x.length >= 2)[0];
    if (firstPart && firstPart.length >= 2) s = firstPart;
  }

  // 5. 若偏长（>10 字），优先移除尾部冗余「（节选）」后再规整截取至 ≤14 字
  if (s.length > 10) {
    s = s.replace(/[（(](?:节选|选段|有删改)[）)]/g, '').trim();
  }
  if (s.length > maxLen) {
    const midPart = s.split(/\s*[·•—–\-:：]\s*/).filter((x) => x.length >= 2)[0];
    if (midPart && midPart.length >= 2 && midPart.length <= maxLen) {
      s = midPart;
    }
  }
  if (s.length > maxLen) {
    if (s.startsWith('《') && s.endsWith('》')) {
      s = `${s.slice(0, maxLen - 1)}》`;
    } else {
      s = s.slice(0, maxLen).replace(/[·•—–\-:：、,，/]+$/, '');
    }
  }

  return s.trim() || '文言文精读';
}

/** 运行时清洗文言文副标题/出处中的「题组」「高考文言文模考题组」等冗余信息 */
export function cleanClassicalDisplaySource(rawSource) {
  let s = String(rawSource || '').replace(/<!--[\s\S]*?-->/g, '').trim();
  if (!s) return '';
  s = s
    .replace(/[（(【\[][^）)\]】]*(?:题组|模考|合集|汇编|选编)[^）)\]】]*[）)\]】]/gi, '')
    .replace(/(?:高考)?文言文(?:模考|模拟|真题|阅读|专项)?题组\s*[一二三四五六七八九十\d]*/gi, '')
    .replace(/(?:基础|进阶|专项|模拟|模考)?题组\s*[一二三四五六七八九十\d]+(?:\s*[、,，/与及\-~～]\s*(?:题组\s*)?[一二三四五六七八九十\d]+)*/gi, '')
    .replace(/第\s*\d+(?:\s*[-~～]\s*\d+)?\s*页/g, '')
    .replace(/^[\s·•—–\-:：、,，/]+|[\s·•—–\-:：、,，/]+$/g, '')
    .replace(/\s*[·•]\s*[·•]\s*/g, ' · ')
    .trim();
  return s;
}

/** 为任意文言篇目提取「同结构照骨对比」所需的 4 维骨架（破题立靶 / 核心总论点 / 中段展开套路 / 结尾落脚点） */
export function buildClassicalBoneProfile(passage = {}, points = []) {
  const model = inferClassicalStructureModel(passage);
  const saved = passage?.boneProfile && typeof passage.boneProfile === 'object' ? passage.boneProfile : {};
  const doc = parseClassicalStudyDocument(passage?.rawText || '', points);
  const blocks = buildLayeredClassicalBlocks(doc);
  const layers = blocks.filter((b) => b.kind === 'layer');
  const title = String(passage?.title || '');
  const isLiuguo = title.includes('六国论');

  if (isLiuguo) {
    return {
      passageId: passage.id || 'demo-liuguo',
      title: cleanClassicalDisplayTitle(passage.title || '《六国论》'),
      model,
      opening: saved.opening || '开门否定「兵不利、战不善」世俗误见，立靶直破「弊在赂秦」',
      thesis: saved.thesis || '六国破灭，弊在赂秦（赂秦力亏 + 不赂者以赂者丧）',
      middlePattern: saved.middlePattern || '双线分证：先以韩魏楚「抱薪救火」证赂秦力亏，再以齐燕赵失援证全局联动',
      ending: saved.ending || '「呜呼」转入假设推演，借六国覆辙讽谏北宋统治者勿重蹈妥协旧路',
      thread: passage?.thread || '起笔破谬立论 → 韩魏楚赂秦力亏 → 齐燕赵失援同丧 → 借古讽今收束',
      stageTags: model.tags,
    };
  }

  const firstLayer = layers[0]?.text || doc.paragraphs[0] || '';
  const midLayer = layers[Math.min(1, Math.max(0, layers.length - 1))]?.text || firstLayer;
  const lastLayer = layers[layers.length - 1]?.text || firstLayer;
  const firstSent = (firstLayer.split(/[。！？]/)[0] || firstLayer).trim().slice(0, 34);
  const lastSent = (lastLayer.split(/[。！？]/).filter(Boolean).slice(-1)[0] || lastLayer).trim().slice(0, 34);

  const pivots = CLASSICAL_FUNCTION_WORDS.filter((fw) => midLayer.includes(fw.word))
    .slice(0, 3)
    .map((fw) => `「${fw.word}」`);

  return {
    passageId: passage.id || '',
    title: cleanClassicalDisplayTitle(passage.title || '未命名篇目'),
    model,
    opening: saved.opening || (firstSent ? `起笔切入：「${firstSent}」` : '开篇立意，直入核心对象'),
    thesis: saved.thesis || String(passage?.thesis || '').trim() || (firstSent ? `中心锚点：${firstSent}` : `${model.shortLabel}核心主旨`),
    middlePattern:
      saved.middlePattern ||
      (pivots.length
        ? `中段借 ${pivots.join(' / ')} 推进${model.shortLabel}（共 ${Math.max(1, layers.length)} 个意群层）`
        : `分 ${Math.max(1, layers.length)} 层展开${model.shortLabel}事实与推论`),
    ending: saved.ending || (lastSent ? `结尾落脚：「${lastSent}」` : '收束照应全篇主旨'),
    thread:
      String(passage?.thread || passage?.summary || '').trim() ||
      layers
        .slice(0, 4)
        .map((ly, i) => `第${i + 1}层·${(ly.text.split(/[，。！？]/)[0] || '').slice(0, 8)}`)
        .join(' → ') ||
      model.hint,
    stageTags: model.tags,
  };
}

/** 构造横向「同结构照骨对比」4 行结构矩阵 */
export function buildBoneComparisonMatrix(passages = [], pointsByPassage = new Map()) {
  const profiles = (Array.isArray(passages) ? passages : [])
    .filter(Boolean)
    .slice(0, 3)
    .map((p) => buildClassicalBoneProfile(p, pointsByPassage.get(p.id) || []));

  const dimensions = [
    { key: 'opening', label: '1. 破题立靶' },
    { key: 'thesis', label: '2. 核心总论点' },
    { key: 'middlePattern', label: '3. 中段展开套路' },
    { key: 'ending', label: '4. 结尾落脚点' },
  ];

  return {
    profiles,
    rows: dimensions.map((dim) => ({
      key: dim.key,
      label: dim.label,
      cells: profiles.map((pf) => ({
        passageId: pf.passageId,
        title: pf.title,
        text: pf[dim.key] || '—',
      })),
    })),
  };
}

/**
 * V1.6 句级三色分类（柔和浅松绿=中心句/分论点，暖琥珀=论据，浅天青蓝=逻辑枢纽）
 */
export function classifyLayerSentencesTriColor(layerText) {
  const sents = (String(layerText || '').match(/[^。！？]+[。！？]?/g) || [String(layerText || '')])
    .map((s) => s.trim())
    .filter(Boolean);
  return sents.map((text, idx) => {
    const isHinge =
      LAYER_PIVOT_RE.test(text) ||
      /(?:然则|虽然|是以|于是|故曰|故不|是故|岂|况|向使|苟以|呜呼|嗟夫|悲夫|何哉)/.test(text);
    const isThesis =
      idx === 0 ||
      /(?:者，.*也|弊在|之道|之本|非.*也|莫如|不可不|所以.*也|异也|为国者无使)/.test(text) ||
      (idx === sents.length - 1 && sents.length >= 2 && /[！？]$/.test(text));
    const isEvidence =
      /(?:韩|魏|楚|齐|燕|赵|秦|古人云|犹|譬如|昔|尝|史|百倍|斩荆棘|割|城|兵|陈涉|始皇)/.test(text) ||
      (idx > 0 && !isThesis && !isHinge && text.length >= 12);

    let role = 'normal';
    if (isThesis && !isHinge) role = 'thesis';
    else if (isHinge) role = 'hinge';
    else if (isEvidence) role = 'evidence';

    return { index: idx, text, role };
  });
}

function splitClassicalSentences(layerText) {
  return (String(layerText || '').match(/[^。！？]+[。！？]?/g) || [String(layerText || '')])
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 为「联动点亮」与「抽骨透视」双视图生成精细句级语义标注：
 * - role: 'thesis' | 'evidence' | 'hinge' | 'normal'
 * - linkCapsule: 联动点亮中附在结构句尾的迷你胶囊（总论点/中心句、分论点中心句、正反对比论据、类比/情感论据、逻辑枢纽等）
 * - isCoreSkeleton: 抽骨透视中是否作为核心逻辑骨架句透出（浅松绿底纹 + 深墨字；false 则降为柔和淡灰）
 * - skeletonPrefix: 抽骨透视中嵌入句首的加粗角色标（如【总论点】【分论点】【中心句】【反面假设】【引申】【卒章显志】）
 * - skeletonCapsule: 抽骨透视中附在关键句尾的浅松绿小胶囊（如「总论点/中心句」「中心句/喻证」）
 */
export function annotateClassicalLayerSentences(
  layerText,
  { layerIndex = 0, totalLayers = 1, passageTitle = '' } = {}
) {
  const sents = splitClassicalSentences(layerText);
  const total = Math.max(1, Number(totalLayers) || 1);
  const isFirstPara = layerIndex === 0;
  const isLastPara = layerIndex === total - 1 && total > 1;
  const isLiuguo = String(passageTitle || '').includes('六国论') || /弊在赂秦|赂秦而力亏|以地事秦/.test(String(layerText || ''));

  const items = sents.map((text, idx) => {
    const isLastSent = idx === sents.length - 1;
    let role = 'normal';
    let linkCapsule = '';
    let isCoreSkeleton = false;
    let skeletonPrefix = '';
    let skeletonCapsule = '';

    // 1. 针对《六国论》核心句段精准匹配（兼容 4 段示范版与 5/6 段完整教材版，不写死段落下标）
    if (isLiuguo) {
      if (/弊在赂秦/.test(text) && /非兵不利/.test(text)) {
        return { index: idx, text, role: 'thesis', linkCapsule: '总论点/中心句', isCoreSkeleton: true, skeletonPrefix: '【总论点】', skeletonCapsule: '总论点/中心句' };
      }
      if (/赂秦而力亏/.test(text)) {
        return { index: idx, text, role: 'thesis', linkCapsule: '分论点中心句', isCoreSkeleton: true, skeletonPrefix: '【分论点】', skeletonCapsule: '分论点一' };
      }
      if (/^或曰/.test(text)) {
        return { index: idx, text, role: 'hinge', linkCapsule: '逻辑枢纽', isCoreSkeleton: false, skeletonPrefix: '', skeletonCapsule: '' };
      }
      if (/不赂者以赂者丧/.test(text)) {
        return { index: idx, text, role: 'thesis', linkCapsule: '分论点中心句', isCoreSkeleton: true, skeletonPrefix: '【分论点】', skeletonCapsule: '分论点二' };
      }
      if (/^故曰/.test(text)) {
        return { index: idx, text, role: 'hinge', linkCapsule: '逻辑枢纽', isCoreSkeleton: true, skeletonPrefix: '【收束】', skeletonCapsule: '' };
      }
      if (/然则诸侯之地有限/.test(text)) {
        return { index: idx, text, role: 'hinge', linkCapsule: '逻辑枢纽', isCoreSkeleton: true, skeletonPrefix: '【中心句】', skeletonCapsule: '中心句/推论' };
      }
      if (/故不战而强弱胜负已判/.test(text)) {
        return { index: idx, text, role: 'thesis', linkCapsule: '分论点中心句', isCoreSkeleton: true, skeletonPrefix: '【分论点】', skeletonCapsule: '分论点中心句' };
      }
      if (/抱薪救火|以地事秦/.test(text)) {
        return { index: idx, text, role: 'evidence', linkCapsule: '类比/情感论据', isCoreSkeleton: true, skeletonPrefix: '【中心句】', skeletonCapsule: '中心句/喻证' };
      }
      if (/较秦之所得|秦以攻取之外|思厥先祖父|今日割五城/.test(text)) {
        return { index: idx, text, role: 'evidence', linkCapsule: '正反对比论据', isCoreSkeleton: false, skeletonPrefix: '', skeletonCapsule: '' };
      }
      if (/齐人未尝赂秦/.test(text)) {
        return { index: idx, text, role: 'thesis', linkCapsule: '分论点中心句', isCoreSkeleton: true, skeletonPrefix: '【分论点】', skeletonCapsule: '分论点中心句' };
      }
      if (/^是故/.test(text)) {
        return { index: idx, text, role: 'hinge', linkCapsule: '逻辑枢纽', isCoreSkeleton: false, skeletonPrefix: '', skeletonCapsule: '' };
      }
      if (/燕赵之君|与嬴而不助|五国既丧|至丹以荆卿|赵尝五战|李牧|洎牧/.test(text)) {
        return { index: idx, text, role: 'evidence', linkCapsule: '史例论据', isCoreSkeleton: false, skeletonPrefix: '', skeletonCapsule: '' };
      }
      if (/以赂秦之地封天下之谋臣/.test(text)) {
        return { index: idx, text, role: 'evidence', linkCapsule: '类比/情感论据', isCoreSkeleton: true, skeletonPrefix: '【反面假设】', skeletonCapsule: '反面假设' };
      }
      if (/^悲夫/.test(text)) {
        return { index: idx, text, role: 'hinge', linkCapsule: '逻辑枢纽', isCoreSkeleton: false, skeletonPrefix: '', skeletonCapsule: '' };
      }
      if (/为国者无使为积威之所劫/.test(text)) {
        return { index: idx, text, role: 'thesis', linkCapsule: '分论点中心句', isCoreSkeleton: true, skeletonPrefix: '【引申】', skeletonCapsule: '中心句/警醒' };
      }
      if (/夫六国与秦皆诸侯/.test(text)) {
        return { index: idx, text, role: 'evidence', linkCapsule: '正反对比论据', isCoreSkeleton: false, skeletonPrefix: '', skeletonCapsule: '' };
      }
      if (/苟以天下之大/.test(text)) {
        return { index: idx, text, role: 'thesis', linkCapsule: '卒章显志', isCoreSkeleton: true, skeletonPrefix: '【卒章显志】', skeletonCapsule: '卒章显志' };
      }
      if (/至于颠覆/.test(text)) {
        return { index: idx, text, role: 'normal', linkCapsule: '', isCoreSkeleton: false, skeletonPrefix: '', skeletonCapsule: '' };
      }
    }

    // 2. 任意文言篇目动态语义识别
    const hasHypothesis = /^(?:呜呼！?)?(?:向使|苟|假使|若使|使|诚使|以.*之地)/.test(text) || /向使|苟以|假使/.test(text);
    const hasMetaphor = /(?:古人云|犹|譬如|譬之|若夫.*犹|如.*之)/.test(text);
    const hasHinge =
      LAYER_PIVOT_RE.test(text) ||
      /(?:然则|虽然|是以|于是|故曰|故不|是故|岂|况|且夫|悲夫|何哉|然而|何也)/.test(text);
    const hasThesis =
      /(?:者，.*也|非.*也|之道|之本|莫如|不可不|所以.*也|弊在|异也|为.*哉|此.*之谓也)/.test(text) ||
      (isFirstPara && idx === 0) ||
      (isLastPara && isLastSent);
    const hasContrast = /(?:较|百倍|非.*于|异变|相反|古之.*今之|强弱|胜负|存亡|成败)/.test(text);
    const hasEmotion = /(?:呜呼|悲夫|嗟夫|惜|哀|岂不痛哉)/.test(text);
    const hasEvidence =
      hasMetaphor ||
      hasContrast ||
      /(?:昔|尝|史|秦|齐|楚|燕|赵|韩|魏|陈涉|始皇|汉|唐|君|臣|兵|城|割|斩)/.test(text) ||
      (idx > 0 && !hasThesis && !hasHinge && text.length >= 14);

    if (isLastPara && isLastSent && (hasThesis || /[！？]$/.test(text) || /也。$/.test(text))) {
      role = 'thesis';
      linkCapsule = '卒章显志';
      isCoreSkeleton = true;
      skeletonPrefix = '【卒章显志】';
      skeletonCapsule = '卒章显志';
    } else if (hasThesis && (!hasHinge || (isFirstPara && idx === 0))) {
      role = 'thesis';
      linkCapsule = isFirstPara && idx === 0 ? '总论点/中心句' : '分论点中心句';
      isCoreSkeleton = true;
      skeletonPrefix = isFirstPara && idx === 0 ? '【总论点】' : isLastPara ? '【引申】' : '【分论点】';
      skeletonCapsule = isFirstPara && idx === 0 ? '总论点/中心句' : '分论点中心句';
    } else if (hasHypothesis) {
      role = hasHinge ? 'hinge' : 'evidence';
      linkCapsule = hasHinge ? '逻辑枢纽' : '类比/情感论据';
      isCoreSkeleton = true;
      skeletonPrefix = '【反面假设】';
      skeletonCapsule = '反面假设';
    } else if (hasMetaphor) {
      role = 'evidence';
      linkCapsule = '类比/情感论据';
      isCoreSkeleton = true;
      skeletonPrefix = '【中心句】';
      skeletonCapsule = '中心句/喻证';
    } else if (hasHinge) {
      role = 'hinge';
      linkCapsule = '逻辑枢纽';
      isCoreSkeleton = /然则|是以|故曰|故不|何也/.test(text) && text.length <= 42;
      if (isCoreSkeleton) {
        skeletonPrefix = '【中心句】';
        skeletonCapsule = '逻辑推论';
      }
    } else if (hasEvidence) {
      role = 'evidence';
      linkCapsule = hasContrast ? '正反对比论据' : hasEmotion ? '类比/情感论据' : '史例论据';
      isCoreSkeleton = false;
    }

    return { index: idx, text, role, linkCapsule, isCoreSkeleton, skeletonPrefix, skeletonCapsule };
  });

  // 兜底：确保每段至少有 1 句核心骨架透出（不出现整段全灰空白），且非核心句保持淡化
  if (items.length && !items.some((s) => s.isCoreSkeleton)) {
    const pick = items.find((s) => s.role === 'thesis') || items[0];
    pick.isCoreSkeleton = true;
    pick.skeletonPrefix = isFirstPara ? '【总论点】' : isLastPara ? '【卒章显志】' : '【中心句】';
    pick.skeletonCapsule = isFirstPara ? '总论点/中心句' : isLastPara ? '卒章显志' : '中心句';
    if (pick.role === 'normal') {
      pick.role = 'thesis';
      pick.linkCapsule = pick.skeletonCapsule;
    }
  }

  return items;
}

/** 为任意文言段落生成「第N段 · 精炼段旨（作用）」标题 */
export function deriveClassicalParagraphTitle(layerText, layerIndex, totalLayers, passage = {}) {
  const n = layerIndex + 1;
  const text = String(layerText || '');
  const title = String(passage?.title || '');
  const isLiuguo = title.includes('六国论') || /弊在赂秦|赂秦而力亏/.test(text);
  const isGuoqin = title.includes('过秦论') || /仁义不施而攻守之势异也|奋六世之余烈/.test(text);

  if (isLiuguo) {
    if (/非兵不利|弊在赂秦/.test(text)) return `第${n}段 · 提笔破谬（立论）`;
    if (/较秦之所得|抱薪救火|诸侯之地有限/.test(text)) return `第${n}段 · 赂秦力亏（对比与喻证）`;
    if (/齐人未尝赂秦|燕赵之君/.test(text)) return `第${n}段 · 不赂者丧（史例分证）`;
    if (/以赂秦之地封/.test(text) && /苟以天下之大/.test(text)) return `第${n}段 · 反面假设与借古讽今（收束）`;
    if (/以赂秦之地封|为国者无使/.test(text)) return `第${n}段 · 反面假设（推演警醒）`;
    if (/苟以天下之大/.test(text)) return `第${n}段 · 借古讽今（卒章显志）`;
  }
  if (isGuoqin) {
    if (/奋六世之余烈|及至始皇/.test(text)) return `第${n}段 · 极写秦兴（铺势立靶）`;
    if (/陈涉瓮牖/.test(text)) return `第${n}段 · 陈涉起义（微末对照）`;
    if (/仁义不施/.test(text)) return `第${n}段 · 四重对比与卒章显志（收束）`;
  }

  const total = Math.max(1, Number(totalLayers) || 1);
  if (layerIndex === 0) return `第${n}段 · 开篇定调（立论）`;
  if (layerIndex === total - 1 && total > 1) return `第${n}段 · 收束升华（卒章显志）`;
  if (/古人云|犹|譬如/.test(text)) return `第${n}段 · 设喻证理（推演）`;
  if (/较|百倍|非.*于|然而/.test(text)) return `第${n}段 · 正反对比（分证）`;
  return `第${n}段 · 史例分证（展开）`;
}

const ARCHETYPE_STEP_DEFAULTS = Object.freeze({
  M1_refute_build: [
    '先立起世俗表面误区作靶子，直指其非根本原因',
    '紧接亮出核心总论点，并拆出并列或递进的分论主轴',
    '用正反对比、史例与设喻逐线坐实核心论断',
    '借反面假设或因果归结收束前文，放大警醒力度',
    '由史入今卒章显志，直指现实痛点与治世劝诫',
  ],
  M2_history_proof: [
    '提炼历史兴亡核心命题，定下全篇议论基调',
    '选取典型人物或朝代兴衰史实，铺陈关键细节',
    '以转折设问剖析成败根因，揭示表象后的规律',
    '以史为鉴归结治国处世之道，照应开篇主旨',
  ],
  M3_event_allegory: [
    '从具体一事一物写起，细节鲜活克制不空谈',
    '借枢纽词由具体事件顺势转入普遍事理',
    '以小见大点破深层哲理，完成由物及理的跃升',
    '收束点题留白，以简劲议论收拢余韵',
  ],
  M4_contrast: [
    '先立正面标杆或理想图景，确立评判尺度',
    '紧接以反面做法或结果形成鲜明落差',
    '围绕核心维度反复辨析优劣利弊与因果',
    '水到渠成归结取舍之道，强化劝说力量',
  ],
  M5_progressive: [
    '先摆出表层问题或普遍现象，引发阅读关切',
    '借因果/递进枢纽词剥离表象，逐层推进剖析',
    '直抵最深层制度或人性根因，完成核心立论',
    '顺势给出对症治本之策，收束全篇',
  ],
  M6_parallel: [
    '开篇总纲立论，统摄下文各并列维度',
    '展开第一维度核心分论与典型论据',
    '展开第二维度并列分论，与前文互为补充',
    '综合各维收束合论，回扣全篇中心',
  ],
  M7_narrative: [
    '交代时间地点与人物背景，自然引入情境',
    '依时空或事件顺序铺展景物与关键言行',
    '由景入情或由事生发，点出内在情志转折',
    '抒怀议论收束全篇，达到情景交融',
  ],
});

function trimShort(str, max = 38) {
  const s = String(str || '').replace(/^[「“]|["」]$/g, '').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function extractEvidenceBullets(layerText, fallbackRole = '') {
  const sents = splitClassicalSentences(layerText);
  const picked = [];
  for (const s of sents) {
    if (/(?:较|百倍|抱薪救火|古人云|齐|燕|赵|韩|魏|楚|陈涉|始皇|昔|尝|譬如|犹|非.*于)/.test(s)) {
      picked.push(trimShort(s, 30));
      if (picked.length >= 2) break;
    }
  }
  if (!picked.length && fallbackRole) {
    picked.push(trimShort(fallbackRole, 34));
  }
  if (!picked.length && sents.length > 1) {
    picked.push(trimShort(sents[1], 30));
  }
  return picked.slice(0, 2);
}

/**
 * 构建 V1.6 文言文精读单篇的「论证结构图」树状流程数据与「论证母模拆解」步骤（兼容任意篇目动态生成）
 */
export function buildClassicalArgumentFlow(passage = {}, layers = [], analysesMap = {}) {
  const model = inferClassicalStructureModel(passage);
  const list = Array.isArray(layers) ? layers : [];
  const title = String(passage?.title || '');
  const allText = list.map((l) => l?.text || '').join('\n');
  const isLiuguo = title.includes('六国论') || (/弊在赂秦/.test(allText) && /抱薪救火/.test(allText));
  const isGuoqin = title.includes('过秦论') || /仁义不施而攻守之势异也/.test(allText);

  const nodes = list.map((ly, idx) => {
    const saved = analysesMap[`${passage.id}#l${idx}`] || null;
    const an = deriveLayerStructureAnalysis(ly.text, idx, list.length, null, saved);
    const stageBadge = model.tags[idx] || (idx === 0 ? '【起】立论' : idx === list.length - 1 ? '【结】收束' : `【层 ${idx + 1}】推进`);
    return {
      layerIndex: idx,
      stageBadge,
      thesis: an.core,
      evidence: an.role,
      hinge: an.method,
    };
  });

  // 1. 构建右侧竖栏「论证母模拆解」步骤（每步 1~2 行）
  const profile = buildClassicalBoneProfile(passage, []);
  const defaultDescs = ARCHETYPE_STEP_DEFAULTS[model.key] || ARCHETYPE_STEP_DEFAULTS.M1_refute_build;
  const archetypeSteps = model.tags.map((rawTag, i) => {
    const m = String(rawTag).match(/^(【[^】]+】)\s*(.*)$/);
    const mark = m ? m[1] : `【步${i + 1}】`;
    const label = m ? m[2] : rawTag;
    let desc = defaultDescs[i] || model.hint;
    if (isLiuguo && model.key === 'M1_refute_build') {
      const liuguoDescs = [
        '开篇破除「兵不利、战不善」世俗误见，立靶直击要害',
        '亮出总论点「弊在赂秦」，拆出赂秦力亏与失援同丧双线',
        '第2段对比喻证赂秦力亏，第3段逐国史例证不赂者以赂者丧',
        '第4段反面假设六国并力西向，警醒为国者无使为积威所劫',
        '篇末卒章显志，借六国覆亡故事讽谏北宋切勿重蹈妥协旧路',
      ];
      desc = liuguoDescs[i] || desc;
    } else if (i === 0 && profile.opening) {
      desc = trimShort(profile.opening, 42);
    } else if (i === 1 && profile.thesis) {
      desc = trimShort(profile.thesis, 42);
    } else if (i === model.tags.length - 1 && profile.ending) {
      desc = trimShort(profile.ending, 42);
    }
    return { mark, label, desc };
  });

  // 2. 构建主区可视化树状流程图（顶部总论点 → 分叉并列分论点卡片 → 汇聚过渡/推演 → 底部深框卒章显志）
  const lastIdx = Math.max(0, list.length - 1);
  let tree;

  if (isLiuguo && list.length >= 4) {
    const b1Saved = analysesMap[`${passage.id}#l1`];
    const b2Saved = analysesMap[`${passage.id}#l2`];
    const endSaved = analysesMap[`${passage.id}#l${lastIdx}`];
    tree = {
      root: {
        badge: '核心总论点',
        title: String(passage?.thesis || '').trim() || '六国破灭，非兵不利，战不善，弊在赂秦。',
        detail: '破「兵不利、战不善」世俗归因 → 立「赂秦力亏 + 不赂者丧」双线主轴',
        layerIndex: 0,
      },
      branches: [
        {
          id: 'branch-1',
          badge: '分论点一 · 第2段',
          title: b1Saved?.core || '赂秦而力亏，破灭之道也',
          bullets: b1Saved?.role
            ? [trimShort(b1Saved.role, 34)]
            : ['韩魏楚割地：秦所得与诸侯所亡皆「百倍」', '古人喻证：「以地事秦，犹抱薪救火」'],
          layerIndex: 1,
        },
        {
          id: 'branch-2',
          badge: '分论点二 · 第3段',
          title: b2Saved?.core || '不赂者以赂者丧（盖失强援）',
          bullets: b2Saved?.role
            ? [trimShort(b2Saved.role, 34)]
            : ['齐：与嬴而不助五国，五国丧而齐不免', '燕赵：丹以荆卿速祸，赵诛李牧用武不终'],
          layerIndex: 2,
        },
      ],
      transition: {
        badge: '反面假设 · 推演过渡',
        title: '以赂秦之地封谋臣、礼奇才，并力西向',
        detail: '反衬六国本有胜势，却「为秦人积威之所劫」，推出「为国者无使为积威之所劫哉」',
        layerIndex: list.length >= 5 ? 3 : lastIdx,
      },
      conclusion: {
        badge: '收束 · 卒章显志',
        title: endSaved?.core || '借古讽今：苟以天下之大，下而从六国破亡之故事，是又在六国下矣',
        detail: '以六国破亡故事警醒当朝统治者，将史论升华至现实讽谏',
        layerIndex: lastIdx,
      },
    };
  } else if (isGuoqin && list.length >= 3) {
    tree = {
      root: {
        badge: '核心总论点',
        title: String(passage?.thesis || '').trim() || '仁义不施而攻守之势异也。',
        detail: '以强秦暴兴与陈涉微起构成极端反差，破除唯兵力地势论',
        layerIndex: lastIdx,
      },
      branches: [
        {
          id: 'branch-1',
          badge: '分论一 · 秦兴之盛',
          title: '始皇奋六世余烈，威振四海、北筑长城',
          bullets: ['吞二周亡诸侯，南取百越、北却匈奴七百余里', '极言强秦武力与疆域鼎盛，立起反差靶子'],
          layerIndex: 0,
        },
        {
          id: 'branch-2',
          badge: '分论二 · 陈涉之微',
          title: '瓮牖绳枢之子斩木揭竿，天下云集响应',
          bullets: ['才能、兵卒、兵器远逊九国，却一举亡秦族', '四重极值对比推向「成败异变，何也？」之问'],
          layerIndex: 1,
        },
      ],
      transition: {
        badge: '设问推演 · 过渡节点',
        title: '试使山东之国与陈涉度长絜大，不可同年而语',
        detail: '一夫作难而七庙隳，强逼读者追问强秦速亡的根本症结',
        layerIndex: lastIdx,
      },
      conclusion: {
        badge: '收束 · 卒章显志',
        title: '仁义不施而攻守之势异也',
        detail: '篇末一句点破主旨，借秦亡鉴戒当朝须行仁义重守成',
        layerIndex: lastIdx,
      },
    };
  } else {
    // 任意篇目动态生成树状论证结构图（按真实段落数 N 动态决定分支数与过渡节点）
    const rootTitle =
      String(passage?.thesis || '').trim() ||
      (nodes[0] ? trimShort(nodes[0].thesis.replace(/^起句锚定：/, ''), 36) : `${model.shortLabel}核心主旨`);
    const rootDetail = nodes[0] ? trimShort(nodes[0].evidence || model.hint, 44) : model.hint;

    let branchIndices = [];
    let transitionIdx = -1;
    if (list.length >= 5) {
      branchIndices = list.length >= 6 ? [1, 2, 3] : [1, 2];
      transitionIdx = list.length - 2;
    } else if (list.length === 4) {
      branchIndices = [1, 2];
      transitionIdx = -1;
    } else if (list.length === 3) {
      branchIndices = [0, 1];
      transitionIdx = -1;
    } else if (list.length === 2) {
      branchIndices = [1];
    }

    const cnNums = ['一', '二', '三', '四'];
    const branches = branchIndices.map((lIdx, bIdx) => {
      const nd = nodes[lIdx];
      const lyText = list[lIdx]?.text || '';
      return {
        id: `branch-${bIdx + 1}`,
        badge: `分论点${cnNums[bIdx] || (bIdx + 1)} · 第${lIdx + 1}段`,
        title: trimShort((nd?.thesis || '').replace(/^起句锚定：/, ''), 34) || `第${lIdx + 1}段核心分论`,
        bullets: extractEvidenceBullets(lyText, nd?.evidence || ''),
        layerIndex: lIdx,
      };
    });

    let transition = null;
    if (transitionIdx >= 0 && nodes[transitionIdx]) {
      transition = {
        badge: `推演过渡 · 第${transitionIdx + 1}段`,
        title: trimShort(nodes[transitionIdx].thesis.replace(/^起句锚定：/, ''), 38),
        detail: trimShort(nodes[transitionIdx].hinge || nodes[transitionIdx].evidence, 44),
        layerIndex: transitionIdx,
      };
    } else if (list.length >= 3) {
      const lastSents = splitClassicalSentences(list[lastIdx]?.text || '');
      if (lastSents.length >= 2) {
        transition = {
          badge: `中后段推演 · 第${lastIdx + 1}段`,
          title: trimShort(lastSents[0], 36),
          detail: trimShort(nodes[lastIdx]?.hinge || '承前分证推演，引出最终落脚点', 42),
          layerIndex: lastIdx,
        };
      }
    }

    const lastNode = nodes[lastIdx];
    const lastSents = splitClassicalSentences(list[lastIdx]?.text || '');
    const closingLine = lastSents.length ? lastSents[lastSents.length - 1] : '';
    const conclusion = {
      badge: '收束 · 卒章显志',
      title: trimShort(closingLine || lastNode?.thesis || profile.ending || '收束全篇，归结主旨', 40),
      detail: trimShort(lastNode?.evidence || profile.ending || model.hint, 44),
      layerIndex: lastIdx,
    };

    tree = {
      root: {
        badge: '核心总论点',
        title: rootTitle,
        detail: rootDetail,
        layerIndex: 0,
      },
      branches,
      transition,
      conclusion,
    };
  }

  return {
    model,
    nodes,
    tree,
    archetypeSteps,
  };
}

/** 内置 2 篇经典同结构对照示范篇目（仅当本地 passages 为空时按需提供示范，绝不覆盖或清空用户数据） */
export const DEMO_COMPARISON_PASSAGES = Object.freeze([
  Object.freeze({
    id: 'demo-liuguo-v16',
    title: '《六国论》',
    source: '苏洵 · 嘉祐集',
    structureModel: 'M1_refute_build',
    thesis: '六国破灭，非兵不利，战不善，弊在赂秦。',
    thread: '起笔破谬（第1段） → 史例反证赂秦力亏（第2段） → 逐国析因不赂者丧（第3段） → 反面假设借古讽今（第4段）',
    rawText: [
      '六国破灭，非兵不利，战不善，弊在赂秦。赂秦而力亏，破灭之道也。或曰：六国互丧，率赂秦耶？曰：不赂者以赂者丧，盖失强援，不能独完。故曰：弊在赂秦也。',
      '秦以攻取之外，小则获邑，大则得城。较秦之所得，与战胜而得者，其实百倍；诸侯之所亡，与战败而亡者，其实亦百倍。然则诸侯之地有限，暴秦之欲无厌，奉之弥繁，侵之愈急。故不战而强弱胜负已判矣。至于颠覆，理固宜然。古人云：“以地事秦，犹抱薪救火，薪不尽，火不灭。”此言得之。',
      '齐人未尝赂秦，终继五国迁灭，何哉？与嬴而不助五国也。五国既丧，齐亦不免矣。燕赵之君，始有远略，能守其土，义不赂秦。是故燕虽小国而后亡，斯用兵之效也。至丹以荆卿为计，始速祸焉。赵尝五战于秦，二败而三胜。后秦击赵者再，李牧连却之。洎牧以谗诛，邯郸为郡，惜其用武而不终也。',
      '呜呼！以赂秦之地封天下之谋臣，以事秦之心礼天下之奇才，并力西向，则吾恐秦人食之不得下咽也。悲夫！有如此之势，而为秦人积威之所劫，日削月割，以趋于亡。为国者无使为积威之所劫哉！夫六国与秦皆诸侯，其势弱于秦，而犹有可以不赂而胜之之势。苟以天下之大，下而从六国破亡之故事，是又在六国下矣。',
    ].join('\n\n'),
  }),
  Object.freeze({
    id: 'demo-guoqin-v16',
    title: '《过秦论》（节选）',
    source: '贾谊 · 新书',
    structureModel: 'M1_refute_build',
    thesis: '仁义不施而攻守之势异也。',
    thread: '极写秦兴之盛（第1段） → 对比陈涉之微（第2段） → 设问破谬卒章显志（第3段）',
    boneProfile: {
      opening: '先铺陈秦吞六国之势，与陈涉揭竿而起形成悬殊反差，树立「为何强秦速亡」之靶',
      thesis: '强秦速亡并非兵弱城浅，根本在于「仁义不施而攻守之势异也」',
      middlePattern: '四重极值对比（陈涉与九国之师对比：武器、兵力、谋士、地盘全线劣势却推翻强秦）',
      ending: '篇末一句卒章显志，以强秦覆灭警醒汉文帝须施仁义、重守成',
    },
    rawText: [
      '及至始皇，奋六世之余烈，振长策而御宇内，吞二周而亡诸侯，履至尊而制六合，执敲扑而鞭笞天下，威振四海。南取百越之地，以为桂林、象郡；百越之君，俯首系颈，委命下吏。乃使蒙恬北筑长城而守藩篱，却匈奴七百余里。',
      '然而陈涉瓮牖绳枢之子，氓隶之人，而迁徙之徒也；才能不及中人，非有仲尼、墨翟之贤，陶朱、猗顿之富；蹑足行伍之间，而倔起阡陌之中，率疲弊之卒，将数百之众，转而攻秦；斩木为兵，揭竿为旗，天下云集响应，赢粮而景从。山东豪俊遂并起而亡秦族矣。',
      '且夫天下非小弱也，雍州之地，崤函之固，自若也。陈涉之位，非尊于齐、楚、燕、赵、韩、魏、宋、卫、中山之君也；锄耰棘矜，非铦于钩戟长铩也；谪戍之众，非抗于九国之师也；深谋远虑，行军用兵之道，非及乡时之士也。然而成败异变，功业相反，何也？试使山东之国与陈涉度长絜大，比权量力，则不可同年而语矣。然秦以区区之地，致万乘之势，序八州而朝同列，百有余年矣；然后以六合为家，崤函为宫；一夫作难而七庙隳，身死人手，为天下笑者，何也？仁义不施而攻守之势异也。',
    ].join('\n\n'),
  }),
]);

/** 构造文言文 AI / 免 API 诊断提示词（白区过滤 + 论证母模 + 行文结构层） */
export function buildClassicalCapturePrompt(rawText = '') {
  const modelsList = CLASSICAL_STRUCTURE_MODELS.map((m) => `${m.key} (${m.label})`).join(' / ');
  return [
    '你是高中语文文言文精读教研助手。请对所附文言文做运行时白区过滤与行文结构诊断，并只输出合法 JSON（不要 Markdown 围栏）：',
    '1. 白区过滤：剔除人名、地名、官职与浅白词，仅筛出 5~8 个高价值核心实词/词类活用/特殊句式考点；',
    `2. 论证母模（structureModel 必须从以下选 1 个）：${modelsList}`,
    '3. 输出 JSON 格式：',
    '{"title":"篇名","source":"出处","structureModel":"M1_refute_build","thesis":"一句话总论点","thread":"起笔→中段→结尾脉络","boneProfile":{"opening":"破题立靶","thesis":"核心总论点","middlePattern":"中段展开套路","ending":"结尾落脚点"},"points":[{"term":"字词","category":"shici|huoyong|syntax","sentence":"原句","meaning":"准确释义","misconception":"易错点"}]}',
    rawText ? `\n原文：\n${String(rawText).slice(0, 3500)}` : '\n请结合所附图片直接识别并完成诊断。',
  ].join('\n');
}

/**
 * 解析文言文 AI / 免 API 诊断返回的 JSON（兼容 Markdown 围栏，自动归一化结构母模与核心考点）
 */
export function parseClassicalDiagnosisJson(rawText, fallbackRawProse = '') {
  const cleaned = String(rawText || '')
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
  if (!cleaned) return { ok: false, error: '请先粘贴外部 AI 返回的文言文诊断 JSON' };
  let obj = null;
  try {
    obj = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        obj = JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return { ok: false, error: '文言文 JSON 解析失败，请确认复制了完整的大括号内容' };
      }
    } else {
      return { ok: false, error: '未检测到合法 JSON 对象，请检查粘贴内容' };
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, error: '返回结果必须是 JSON 对象' };
  }

  const title = String(obj.title || '').trim();
  const source = String(obj.source || '').trim();
  const thesis = String(obj.thesis || '').trim();
  const thread = String(obj.thread || '').trim();
  const boneProfile = obj.boneProfile && typeof obj.boneProfile === 'object' ? obj.boneProfile : null;
  const inferredModel = inferClassicalStructureModel({
    title,
    thesis,
    rawText: fallbackRawProse || '',
    structureModel: obj.structureModel || obj.archetypeKey || '',
  });
  const rawPts = Array.isArray(obj.points) ? obj.points : [];
  const normalizedPts = rawPts
    .filter((p) => p && typeof p === 'object' && String(p.term || '').trim())
    .map((p) => ({
      term: String(p.term || '').trim(),
      category: ['shici', 'huoyong', 'syntax', 'xuci'].includes(p.category) ? p.category : 'shici',
      sentence: String(p.sentence || '').trim(),
      meaning: String(p.meaning || '').trim(),
      misconception: String(p.misconception || '').trim(),
    }));

  return {
    ok: true,
    data: {
      title,
      source,
      structureModel: inferredModel.key,
      structureModelLabel: inferredModel.label,
      thesis,
      thread,
      boneProfile,
      points: normalizedPts,
    },
  };
}
