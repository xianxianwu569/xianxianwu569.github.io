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
import { stripModernReadingQuestions } from './doc-picker.js';
export { stripModernReadingQuestions };
import {
  CHINESE,
  CLASSICAL_ARGUMENT_STRUCTURES,
  CLASSICAL_GENRES,
  normalizeClassicalStructureType,
  getClassicalStructureMeta,
  normalizeClassicalGenre,
  getClassicalGenreMeta,
  CLASSICAL_LOGIC_WORDS,
  CLASSICAL_STANDARD_BADGES,
  normalizeClassicalBadge,
  extractClassicalLogicWord,
} from './taxonomy-dictionary.js';
import { enrollToFourRoundReview, applyReviewStatus } from './review-enroll.js';
import { buildSnapshot, SNAPSHOT_KEY } from './review-snapshot.js';
import { startOfDay, DAY } from './review.js';
import {
  syncPassageDay0Flag,
  buildClassicalPrompt,
  splitClassicalMaterials,
  normalizeClassicalDiagram,
  normalizeClassicalLayersV21,
  normalizeClassicalThesis,
  normalizeClassicalHighlightCategory,
  normalizeClassicalParagraphsV22,
  normalizeClassicalGraphV22,
  CLASSICAL_CLICHE_BLACKLIST,
  CLASSICAL_GRAPH_RELATIONS,
} from './classical.js';
export {
  splitClassicalMaterials,
  CLASSICAL_ARGUMENT_STRUCTURES,
  normalizeClassicalStructureType,
  getClassicalStructureMeta,
  normalizeClassicalDiagram,
  normalizeClassicalLayersV21,
  normalizeClassicalThesis,
  normalizeClassicalHighlightCategory,
  normalizeClassicalParagraphsV22,
  normalizeClassicalGraphV22,
};
import { parseTolerantJson } from './safe-json.js';
import {
  GENRE_LABELS,
  STAGE_WHITELIST,
  EDGE_RELATION_WHITELIST,
  AMBER_EDGE_RELATIONS,
  normalizeEdgeRelation,
  MULTI_COMBO_WHITELIST,
  MULTI_RELEVANCE_WHITELIST,
  isV3ClassicalPayload,
  normalizeClassicalAnalysis,
  formatClassicalDisplayTitle,
  buildV3GraphData,
} from './classical-structure-v3.js';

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
export const MODERN_THEMES = CHINESE.readingLayer.modernThemes;
export const EMOTION_SPECTRUM = CHINESE.readingLayer.emotionSpectrum;
export const CLASSICAL_ARCHETYPES = CHINESE.readingLayer.classicalArchetypes;
export const DELIVERY_FAULTS = CHINESE.deliveryLayer.faults;

/**
 * 旧版中文名（含单字代号 / 旧称）→ 极简纯中文标签 的兼容别名表
 */
const LEGACY_ANOMALY_ALIASES = Object.freeze([
  ['超常搭配', 'R1'],
  ['搭配反常', 'R1'],
  ['详略反常', 'R2'],
  ['拟人拟物', 'R3'],
  ['拟人称谓', 'R3'],
  ['刻意重复', 'R4'],
  ['重复反常', 'R4'],
  ['句式与标点', 'R5'],
  ['句式反常', 'R5'],
  ['看似赘余', 'R6'],
  ['多余动作', 'R6'],
  ['逻辑与情理', 'R7'],
  ['逻辑反常', 'R7'],
  ['数量与尺度', 'R8'],
  ['用词分量', 'R8'],
  ['叙述视角与时序', 'R9'],
  ['叙述层反常', 'R9'],
]);

/**
 * 取现代文语言反常的极简纯中文标签（4~5 字）。
 * - 传入 `R1`~`R9` 编码 → 返回对应纯中文标签（如 `搭配反常`）；
 * - 传入已是纯中文标签 / 旧中文名 → 统一映射为纯中文标签；
 * - 旧存档若残留「R1 · 搭 · 超常搭配」等旧格式 → 自动清洗为纯中文标签。
 */
export function getModernAnomalyLabel(codeOrName) {
  const raw = String(codeOrName || '').trim();
  if (!raw) return '';
  const hit = READING_ANOMALIES.find((a) => a.code === raw);
  if (hit) return hit.label || hit.name || '';
  const stripped = raw
    .replace(/^R\d+\s*[·:：\-—\s]*/i, '')
    .replace(/^[搭详拟重句余逻量叙]\s*[·:：\-—]\s*/, '')
    .trim();
  const byLabel = READING_ANOMALIES.find((a) => a.label === stripped || a.name === stripped);
  if (byLabel) return byLabel.label || byLabel.name || '';
  const alias = LEGACY_ANOMALY_ALIASES.find(([kw]) => stripped.includes(kw));
  if (alias) {
    const a = READING_ANOMALIES.find((x) => x.code === alias[1]);
    if (a) return a.label || a.name || '';
  }
  return stripped || raw;
}

/** 旧存档 / Prompt 里的旧中文名（含单字代号）→ 统一映射到极简纯中文标签 */
function resolveModernAnomalyName(anomObj, rawName) {
  if (anomObj) return anomObj.label || anomObj.name || '';
  const cleaned = getModernAnomalyLabel(rawName);
  return cleaned;
}

export { CLASSICAL_CLICHE_BLACKLIST, CLASSICAL_GRAPH_RELATIONS };

/** 现代文 AI 精读「套话黑名单」：严禁输出无实质分析的万能空壳词 */
export const MODERN_CLICHE_BLACKLIST = Object.freeze([
  '生动形象',
  '栩栩如生',
  '淋漓尽致',
  '入木三分',
  '跃然纸上',
  '渲染气氛',
  '深化主旨',
]);

export function detectClassicalCliches(text) {
  const s = String(text || '');
  return CLASSICAL_CLICHE_BLACKLIST.filter((w) => s.includes(w));
}

export function detectModernCliches(text) {
  const s = String(text || '');
  return MODERN_CLICHE_BLACKLIST.filter((w) => s.includes(w));
}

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

/** 顶部全篇总纲条：优先读 V2.1 `thesisObj / thesisQuote / flowSummary` 或旧版显式字段，缺失时诚实标注，不编造。 */
export function deriveThesisBar(passage = {}, points = []) {
  const list = Array.isArray(points) ? points : [];
  const locatorSeed = list.find((p) => p && p.sentence) || null;
  const thesisNorm = normalizeClassicalThesis(
    passage?.thesisObj || (passage?.thesisQuote ? { quote: passage.thesisQuote, summary: passage.thesisSummary || passage.summary } : passage?.thesis),
    passage?.summary
  );
  const flowChainText = Array.isArray(passage?.flowChain) && passage.flowChain.length
    ? passage.flowChain.filter(Boolean).join(' → ')
    : '';
  const threadText = String(passage?.flowSummary || passage?.thread || flowChainText || passage?.summary || '').trim();
  return {
    thesis: thesisNorm.text || '总论点未标注',
    thesisQuote: thesisNorm.quote || '',
    thesisSummary: thesisNorm.summary || '',
    locator: String(passage?.locator || '').trim() || (thesisNorm.quote ? `定位句：${thesisNorm.quote}` : (locatorSeed ? `定位句：${locatorSeed.sentence}` : '定位句未标注')),
    thread: threadText || '一句话脉络待梳理',
  };
}

/**
 * 右栏「骨」节点：仅读取显式保存/AI 生成的 `passage.outline`，
 * 彻底废除按考点下标取模（i % 3）硬贴论点/论据/枢纽角色的伪智能逻辑。
 * 无显式大纲时诚实返回空数组 []。
 */
export function deriveSkeletonNodes(passage = {}, _points = []) {
  const custom = Array.isArray(passage?.outline) ? passage.outline : [];
  if (!custom.length) return [];
  return custom
    .filter((n) => n && typeof n === 'object')
    .map((n, i) => {
      const role = normalizeLogicRole(n?.role);
      const roleMeta = role ? ROLE_MAP[role] : null;
      return {
        id: String(n?.id || `node-${i + 1}`),
        role: role || 'normal',
        roleClass: roleMeta ? roleMeta.className : '',
        label: String(n?.label || (roleMeta ? roleMeta.label : `节点 ${i + 1}`)),
        anchor: String(n?.anchor || ''),
        pointIds: Array.isArray(n?.pointIds) ? n.pointIds.map(String) : [],
        archetype: String(n?.archetype || ''),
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
      const label = a ? (a.label || a.name) : getModernAnomalyLabel(code);
      return { code, name: label || code, label: label || code, count };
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
const SUB_LABEL_RE = /^\s*(?:#{1,6}\s*)?(?:【\s*(材料[一二三四五1-5]|甲|乙|丙|丁)\s*】|(材料[一二三四五1-5])\s*[:：]?|#{1,6}\s*(甲|乙|丙|丁)|([甲乙丙丁]))\s*$/;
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
  // 3. 清洗 MinerU 残留的 LaTeX 脚注上标（如 $^{①}$、$^{2}$ → ① / 2）与反斜杠转义（如 6\~9 → 6~9）
  s = s.replace(/\$\s*\^\s*\{([^}]+)\}\s*\$/g, '$1');
  s = s.replace(/\\([~_*#\-])/g, '$1');
  // 4. 逐行去除行首 Markdown 井号、孤立页码行与首尾多余空白
  const lines = s
    .split('\n')
    .map((ln) => ln.replace(/^\s*#{1,6}\s+/, '').replace(/[ \t]+$/g, ''))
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
      const label = (subOnly[1] || subOnly[2] || subOnly[3] || subOnly[4] || '').trim();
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

/**
 * V2.0 宁缺毋滥：彻底废除「拿虚词表充实词、拿首句前 6 字充句式考点」的本地造假逻辑。
 * 无真实收录考点时恒返回空数组 []，由界面引导通过 AI / 免 API 助手或手动划词收录。
 */
export function extractAutoCorePointsForPassage() {
  return [];
}

/**
 * 整篇一键「跳过自检，直接入 4 轮」：
 * - 若已有待自检字词（day0Done=false），逐条调用 `skipBlindSelfCheck()` 入 1/3/7/15 天 4 轮轨；
 * - 若本篇尚无真实收录字词，严禁本地伪造假考点，诚实返回 `{ ok: false, count: 0, autoCreated: 0, reason: 'no-points' }`。
 */
export async function enrollPassageDirectToFourRound(passage, existingPoints = [], now = Date.now()) {
  if (!passage || !passage.id) return { ok: false, count: 0, autoCreated: 0, reason: 'no-passage' };
  const pts = Array.isArray(existingPoints) ? existingPoints : [];
  if (pts.length === 0) {
    return { ok: false, count: 0, autoCreated: 0, reason: 'no-points' };
  }
  const pending = pts.filter((p) => p && !p.day0Done);
  const autoCreated = 0;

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
    // 优先保留原书自然段；仅当整篇原文未分段（单段且超 140 字，如《州县提纲·洁己》）时智能切分为 3~4 个意群层，
    // 已含 2 段及以上自然段时严格保持原物理分段，绝不二次重切导致段号错位。
    if (proseBlocks.length === 1 && text.length > 140) {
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

/**
 * 全站唯一文言文物理分段纯函数（录入处 API / 免 API / 解析校准 / 数据库落盘 / 精读室展示共用同一套分段）：
 * - 已传入确定数组或带 `physicalParagraphs` 的篇目对象时原样规整返回（幂等，严禁二次重切）；
 * - 否则先经 `parseClassicalStudyDocument` 清洗剥离习题/出处/注释，再按自然段保留（单段超 140 字按语义切为 3~4 段），
 *   返回确定的 `string[]`（索引 0..N-1 严格对应 `[第1段]`..`[第N段]`）。
 */
export function segmentClassicalPhysicalParagraphs(input) {
  if (Array.isArray(input)) {
    return input.map((s) => String(s || '').trim()).filter(Boolean);
  }
  if (input && typeof input === 'object' && Array.isArray(input.physicalParagraphs) && input.physicalParagraphs.length) {
    return input.physicalParagraphs.map((s) => String(s || '').trim()).filter(Boolean);
  }
  const raw = typeof input === 'string'
    ? input
    : String(input?.rawText || input?.text || '').trim();
  if (!raw) return [];
  const doc = parseClassicalStudyDocument(raw);
  const blocks = buildLayeredClassicalBlocks(doc);
  return blocks
    .filter((b) => b.kind === 'layer' && String(b.text || '').trim())
    .map((b) => String(b.text).trim());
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

/**
 * 读取任意文言意群层的三项结构分析（本层核心 / 推进方式 / 结构作用）：
 * 仅返回用户手填或 AI/免 API 落盘的真实分析；彻底废除按段序写死「开篇定调/承上启下/收束全篇」的假分析。
 */
export function deriveLayerStructureAnalysis(_layerText, _idx, _total, preset = null, saved = null) {
  if (saved && (saved.core || saved.method || saved.role)) {
    return {
      core: String(saved.core || '').trim(),
      method: String(saved.method || '').trim(),
      role: String(saved.role || '').trim(),
      hasData: true,
    };
  }
  if (preset && (preset.core || preset.method || preset.role)) {
    return {
      core: String(preset.core || '').trim(),
      method: String(preset.method || '').trim(),
      role: String(preset.role || '').trim(),
      hasData: true,
    };
  }
  return { core: '', method: '', role: '', hasData: false };
}

/* ---------------------- 白区过滤（严禁本地 37 词硬表凑数） ---------------------- */

const WHITE_ZONE_OFFICIAL_RE = /^(?:太守|刺史|尚书|侍郎|御史|将军|丞相|大夫|县令|博士|太尉|司徒|司马|令尹|主簿|参军|学士|节度使|都督|太傅|少师|国相|诸侯|天子|皇帝|单于)$/;
const WHITE_ZONE_PLACE_RE = /^[\u4e00-\u9fff]{1,2}(?:州|郡|县|山|水|川|城|关|泽|阳|阴|国|都|道|镇|村)$/;
const WHITE_ZONE_PERSON_RE = /^(?:[公王帝侯伯子男]|[\u4e00-\u9fff](?:公|王|帝|侯|氏|君|子|生))$/;
const WHITE_ZONE_SHALLOW_SET = new Set([
  '今天', '明日', '昨日', '众人', '左右', '天下', '百姓', '大臣', '自己', '如此',
  '以为', '不能', '不可', '不知', '于是', '所以', '因此', '可以', '何如', '非常',
  '大喜', '大怒', '大惊', '闻之', '见之', '言之', '谓曰', '对曰', '问曰',
]);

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
 * 白区核心考点过滤（宁缺毋滥版）：
 * 仅对已有的真实考点（AI 返回 / 免 API 回填 / 用户手动收录）执行白区剔除（去掉官职/地名/人名/浅白词）与去重，
 * 彻底删除 37 词硬表匹配与虚词凑满 5 条的本地伪智能造假逻辑。
 */
export function filterClassicalWhiteZoneCorePoints(rawOrCleanText, existingPoints = [], { maxCount = 8 } = {}) {
  const doc = parseClassicalStudyDocument(rawOrCleanText, existingPoints);
  const prose = doc.cleanProse || String(rawOrCleanText || '').trim();
  const sents = prose
    .split(/(?<=[。！？])|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);

  const result = [];
  const seen = new Set();

  for (const pt of Array.isArray(existingPoints) ? existingPoints : []) {
    const term = String(pt?.term || '').trim();
    if (!term || seen.has(term) || isWhiteZoneTerm(term)) continue;
    seen.add(term);
    result.push({
      id: pt.id || `wz-ex-${result.length + 1}`,
      term,
      category: pt.category || 'shici',
      sentence: pt.sentence || sents.find((s) => s.includes(term)) || '',
      meaning: String(pt.meaning || '').trim(),
      misconception: String(pt.misconception || '').trim(),
      alreadyEnrolled: Boolean(pt.id && pt.passageId),
      pointId: pt.id || '',
    });
    if (result.length >= maxCount) break;
  }

  return result;
}

/* ---------------------- V1.5 现代文全文精读引擎（左文 58% 右注 42%） ---------------------- */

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

/**
 * 生成全局唯一现代文篇目 ID（严禁多篇共用同一 ID 导致互相覆盖）。
 * - 时间戳 base36 + 8 位随机 base36 串（比 `dom.js: uid()` 的 5 位熵更高）；
 * - 随机串若因 Math.random 返回极小值而偏短，用 `padEnd` 补齐，杜绝空串；
 * - 兜底：若传入 `now` 与现有篇目冲突（测试/快速连续录入同毫秒），追加递增计数器直至不冲突。
 */
export function generateUniqueModernEssayId(now = Date.now(), existing = null) {
  const list = existing || loadModernEssays();
  const existingIds = new Set((Array.isArray(list) ? list : []).map((e) => e && e.id).filter(Boolean));
  let seq = 0;
  for (;;) {
    const rand = Math.random().toString(36).slice(2, 14).padEnd(8, '0');
    const id = `modern-${now.toString(36)}-${seq > 0 ? `${seq.toString(36)}${rand}` : rand}`;
    if (!existingIds.has(id)) return id;
    seq += 1;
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
  } catch (err) {
    // 配额/序列化失败必须显式上报，严禁静默吞掉导致「第 2 篇存不进去却无提示」
    console.error('[modernEssays] 保存失败', err);
    return false;
  }
}

export function ensureDefaultModernEssay(storage) {
  // 【零记录正式投入使用】不再自动灌入任何示范篇目：现代文精读库默认空态，由用户显式录入。
  return loadModernEssays(storage);
}

/**
 * 规范化现代文 V2.0 结构化细读批注卡：
 * - R1~R9 反常编码（后台保留）与极简纯中文标签（前端展示）
 * - 孙绍振还原法三步：plainRewrite（替换平话）→ lossContrast（对比损失）→ naming（命名）
 * - 好反常三判据：threeCriteriaCheck { nearMetaphor, lossIfRemoved, threeLayers } + isHighValue
 * - 完全向后兼容旧批注（旧 comment 自动映射至 lossContrast，旧 plainRewrite 保留）
 */
export function normalizeModernAnnotation(raw = {}, now = Date.now(), idx = 0) {
  const quote = String(raw?.quote || '').trim();
  const anomObj = READING_ANOMALIES.find((r) => r.code === String(raw?.anomalyCode || '').trim()) || null;
  const anomalyCode = anomObj ? anomObj.code : '';
  const anomalyName = resolveModernAnomalyName(anomObj, raw?.anomalyName);
  const plainRewrite = String(raw?.plainRewrite || '').trim();
  const rawComment = String(raw?.comment || '').trim();
  const lossContrast = String(raw?.lossContrast || raw?.loss || rawComment || '').trim();
  const naming = String(raw?.naming || '').trim();

  const rawCheck = raw?.threeCriteriaCheck && typeof raw.threeCriteriaCheck === 'object' ? raw.threeCriteriaCheck : {};
  const threeCriteriaCheck = {
    nearMetaphor: String(rawCheck.nearMetaphor || '').trim(),
    lossIfRemoved: String(rawCheck.lossIfRemoved || '').trim(),
    threeLayers: String(rawCheck.threeLayers || '').trim(),
  };
  const criteriaPassCount = [
    threeCriteriaCheck.nearMetaphor,
    threeCriteriaCheck.lossIfRemoved,
    threeCriteriaCheck.threeLayers,
  ].filter(Boolean).length;
  const isHighValue = raw?.isHighValue === true || criteriaPassCount >= 2;

  return {
    id: raw?.id || `mann-${now.toString(36)}-${idx + 1}`,
    quote,
    kind: raw?.kind === 'gem' ? 'gem' : 'anomaly',
    source: raw?.source === 'ai' ? 'ai' : 'user',
    anomalyCode,
    anomalyName,
    plainRewrite,
    lossContrast,
    naming,
    threeCriteriaCheck,
    isHighValue,
    // 兼容旧字段：旧视图/测试若读取 comment，始终有真实对比损失内容
    comment: rawComment || lossContrast,
    createdAt: raw?.createdAt || now,
  };
}

export function normalizeModernThemeMeta(rawTheme) {
  if (!rawTheme) return null;
  if (typeof rawTheme === 'string') {
    const s = rawTheme.trim();
    if (!s) return null;
    const hit = MODERN_THEMES.find((t) => t.id === s || t.name === s || t.name.includes(s));
    return hit ? { id: hit.id, name: hit.name, coreTension: hit.coreTension } : { id: '', name: s, coreTension: '' };
  }
  if (typeof rawTheme === 'object') {
    const id = String(rawTheme.id || rawTheme.themeId || '').trim();
    const name = String(rawTheme.name || rawTheme.themeName || '').trim();
    const hit = MODERN_THEMES.find((t) => (id && t.id === id) || (name && (t.name === name || t.name.includes(name))));
    if (hit) {
      return {
        id: hit.id,
        name: hit.name,
        coreTension: String(rawTheme.coreTension || hit.coreTension || '').trim(),
      };
    }
    if (name) return { id, name, coreTension: String(rawTheme.coreTension || '').trim() };
  }
  return null;
}

export function getEmotionWarningForTheme(theme, explicitWarning = '') {
  const w = String(explicitWarning || '').trim();
  if (w) return w;
  const name = String(theme?.name || theme || '');
  if (/自然|物候|乡土|故园/.test(name)) {
    return '警惕情感降维：严禁把「自然与生命观照 / 乡土故园」笼统答成「热爱自然 / 热爱家乡」，必须精准落到情感色谱刻度（如敬畏/怅惘/物是人非的克制）。';
  }
  return '情感色谱提醒：禁止写「表达了作者的思想感情」式空洞套话，必须指明具体复合情调与克制落点。';
}

export function createModernEssay(
  {
    title = '',
    source = '',
    rawText = '',
    annotations = [],
    theme = null,
    emotionSpectrum = null,
    readingFaults = [],
  } = {},
  now = Date.now()
) {
  // 现代文尾部配套习题彻底截断（防正文末尾夹带题干/选项进入数据库与 AI）
  const cleanRaw = stripModernReadingQuestions(cleanRawClassicalText(rawText));
  const paragraphs = cleanRaw
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const cleanTitle = String(title || '').trim() || (paragraphs[0] ? paragraphs[0].slice(0, 16) : '未命名现代文精读');
  const normAnns = (Array.isArray(annotations) ? annotations : [])
    .map((a, idx) => normalizeModernAnnotation(a, now, idx))
    .filter((a) => a.quote);

  const normTheme = normalizeModernThemeMeta(theme);
  const normEmotion =
    emotionSpectrum && typeof emotionSpectrum === 'object'
      ? {
          axis: String(emotionSpectrum.axis || '').trim(),
          shade: String(emotionSpectrum.shade || '').trim(),
          warning: String(emotionSpectrum.warning || '').trim(),
        }
      : null;

  const normFaults = (Array.isArray(readingFaults) ? readingFaults : [])
    .filter((f) => f && DELIVERY_FAULTS.some((d) => d.code === f.code))
    .map((f, i) => {
      const def = DELIVERY_FAULTS.find((d) => d.code === f.code);
      return {
        id: f.id || `mf-${now.toString(36)}-${i + 1}`,
        code: def.code,
        name: def.name,
        note: String(f.note || '').trim(),
        at: f.at || now,
      };
    });

  return {
    id: generateUniqueModernEssayId(now),
    title: cleanTitle,
    source: String(source || '').trim() || '现代文精读',
    rawText: paragraphs.join('\n\n'),
    paragraphs,
    theme: normTheme,
    emotionSpectrum: normEmotion,
    annotations: normAnns,
    readingFaults: normFaults,
    createdAt: now,
    updatedAt: now,
  };
}

/** 盲读先划句 → 对照 AI 复盘：计算用户自划句对 AI 筛出高价值句的命中覆盖率 */
export function computeModernBlindCoverage(annotations = []) {
  const list = Array.isArray(annotations) ? annotations : [];
  const userAnns = list.filter((a) => a && a.source !== 'ai' && a.quote);
  const aiAnns = list.filter((a) => a && a.source === 'ai' && a.quote);
  if (!aiAnns.length) {
    return { userCount: userAnns.length, aiCount: 0, matchedCount: 0, coveragePct: null };
  }
  const isOverlap = (q1, q2) => {
    const a = String(q1 || '').trim();
    const b = String(q2 || '').trim();
    if (!a || !b) return false;
    if (a.includes(b) || b.includes(a)) return true;
    // 最少 5 字公共片段判定同一句命中
    const shorter = a.length <= b.length ? a : b;
    const longer = a.length <= b.length ? b : a;
    if (shorter.length < 5) return false;
    for (let i = 0; i <= shorter.length - 5; i += 2) {
      if (longer.includes(shorter.slice(i, i + 5))) return true;
    }
    return false;
  };
  let matched = 0;
  for (const ai of aiAnns) {
    if (userAnns.some((u) => isOverlap(u.quote, ai.quote))) matched += 1;
  }
  return {
    userCount: userAnns.length,
    aiCount: aiAnns.length,
    matchedCount: matched,
    coveragePct: Math.round((matched / aiAnns.length) * 100),
  };
}

/** 为现代文篇目记录一条「十类阅读错题归因 A~J」并返回更新后的篇目对象（纯函数） */
export function recordModernReadingFault(essay, { code, note = '' } = {}, now = Date.now()) {
  const def = DELIVERY_FAULTS.find((f) => f.code === String(code || '').trim().toUpperCase());
  if (!essay || !def) return null;
  const prev = Array.isArray(essay.readingFaults) ? essay.readingFaults : [];
  const entry = {
    id: `mf-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    code: def.code,
    name: def.name,
    note: String(note || '').trim(),
    at: now,
  };
  return {
    ...essay,
    readingFaults: [...prev, entry],
    updatedAt: now,
  };
}

/** 汇总全库现代文阅读十类错因 A~J 统计（按频次降序） */
export function summarizeModernReadingFaults(essays = []) {
  const counts = new Map();
  for (const e of Array.isArray(essays) ? essays : []) {
    for (const f of Array.isArray(e?.readingFaults) ? e.readingFaults : []) {
      const code = String(f?.code || '').trim().toUpperCase();
      if (!DELIVERY_FAULTS.some((d) => d.code === code)) continue;
      counts.set(code, (counts.get(code) || 0) + 1);
    }
  }
  return DELIVERY_FAULTS.map((d) => ({
    code: d.code,
    name: d.name,
    desc: d.desc || '',
    count: counts.get(d.code) || 0,
  })).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

export function upsertModernEssay(essay, storage) {
  if (!essay || !essay.id) return loadModernEssays(storage);
  const list = loadModernEssays(storage);
  const idx = list.findIndex((e) => e.id === essay.id);
  const next = idx >= 0 ? list.map((e, i) => (i === idx ? essay : e)) : [essay, ...list];
  const ok = saveModernEssays(next, storage);
  return { list: next, ok, id: essay.id };
}

/**
 * 【显式删除整篇现代文】写入 modernEssays 墓碑防云端回弹 + 本地移除 + 广播刷新。
 */
export async function deleteModernEssay(essayId, { confirmed = false, storage = null } = {}) {
  if (!confirmed) {
    throw new Error('删除现代文篇目必须经过用户二次确认（confirmed: true）');
  }
  const id = String(essayId || '').trim();
  if (!id) return { ok: false, remaining: loadModernEssays(storage) };
  const now = Date.now();
  await db.addTombstone('modernEssays', id, now);
  const list = loadModernEssays(storage);
  const target = list.find((e) => e.id === id);
  if (target && Array.isArray(target.annotations)) {
    for (const ann of target.annotations) {
      if (ann?.id) await db.addTombstone('modernAnnotations', ann.id, now);
    }
  }
  const next = list.filter((e) => e.id !== id);
  saveModernEssays(next, storage);
  bus.emit('ledger:changed');
  return { ok: true, deletedId: id, remaining: next };
}

/**
 * 【显式移除单条现代文细读批注卡】写入 modernAnnotations 墓碑防云端同步回弹 + 更新时间戳。
 */
export async function deleteModernAnnotation(essayId, annotationId, { confirmed = false, storage = null } = {}) {
  if (!confirmed) {
    throw new Error('移除现代文细读批注必须经过用户确认（confirmed: true）');
  }
  const eid = String(essayId || '').trim();
  const aid = String(annotationId || '').trim();
  if (!eid || !aid) return { ok: false, essay: null };
  const now = Date.now();
  await db.addTombstone('modernAnnotations', aid, now);
  const list = loadModernEssays(storage);
  let updatedEssay = null;
  const next = list.map((e) => {
    if (e.id !== eid) return e;
    updatedEssay = {
      ...e,
      annotations: (Array.isArray(e.annotations) ? e.annotations : []).filter((a) => a?.id !== aid),
      updatedAt: now,
    };
    return updatedEssay;
  });
  saveModernEssays(next, storage);
  bus.emit('ledger:changed');
  return { ok: Boolean(updatedEssay), essay: updatedEssay, remaining: next };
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

/**
 * V2.0 现代文 AI / 免 API 预筛 Prompt：
 * - 完整注入 R1~R9 九类语言反常定义与识别锚点（搭配反常 / 详略反常 / 拟人称谓 / 重复反常 / 句式反常 / 多余动作 / 逻辑反常 / 用词分量 / 叙述层反常）
 * - 注入 9 大母题与情感色谱（严禁把「人与自然」笼统答成「热爱自然」）
 * - 严格执行孙绍振还原法三步（替换 → 对比[清点成分/承认矛盾/全篇比例] → 命名）
 * - 注入好反常三判据（就近取譬 / 拿掉有损失 / 三层不重复）与命题偏好三检
 * - 内置套话黑名单（严禁输出生动形象、栩栩如生、淋漓尽致、入木三分、跃然纸上、渲染气氛、深化主旨）
 */
export function buildModernPreScreenPrompt(rawText = '') {
  const anomSpec = READING_ANOMALIES.map((a) => `  - ${a.code} ${a.name}：${a.note}（锚点：${a.anchor}）`).join('\n');
  const themeSpec = MODERN_THEMES.map((t) => `${t.id}:${t.name}(${t.coreTension})`).join(' / ');
  const emotionSpec = EMOTION_SPECTRUM.map((e) => `${e.axis}[${e.shades.join('、')}]`).join('；');

  return [
    '你是高中现代文阅读精读导师（只做阅读层细读，不提前灌输考场答题模板）。请严格遵循以下方法论，对所附现代文完成母题色谱判定与反常句细读，并**只输出合法 JSON 对象**（不要 Markdown 围栏与多余解释）：',
    '',
    '【一、九类语言反常（R1~R9 封闭词典，每句必归 1 类）】',
    anomSpec,
    '',
    '【二、九大母题与精细情感色谱】',
    `- 母题库：${themeSpec}`,
    `- 情感色谱：${emotionSpec}`,
    '- 严禁降维禁忌：严禁将「人与自然 / 自然物候」笼统答成「热爱自然」，严禁将「乡土」笼统答成「思乡之情」，必须落到具体复合情调刻度与克制张力。',
    '',
    '【三、孙绍振还原法三步（必须逐句走通）】',
    '1. 替换（plainRewrite）：先改写成普通人最平白、最正常的说法（平话）；',
    '2. 对比（lossContrast）：拿平话与原文逐项对比，写清替换后**具体损失了什么**（须落实「清点成分 / 承认表层矛盾 / 看全篇篇幅比例」之一）；',
    '3. 命名（naming）：把上面看到的损失起一个精准名字（修辞或术语只作为分析的结果，绝不作为起点）。',
    '',
    '【四、好反常三判据 & 命题偏好三检】',
    '- 就近取譬（nearMetaphor）：意象/比喻是否从当下场景或生活质地就近生发，而非生造辞藻；',
    '- 拿掉有损失（lossIfRemoved）：删掉这句/这个反常词后，情感温度、人物心理或结构张力是否明显塌陷；',
    '- 三层不重复（threeLayers）：字面动作/心理潜台词/全篇母题三层是否层层错位不车轱辘重复（不满足可留空字符串 ""）。',
    '- 命题偏好三检：优先挑出「有表层矛盾/有闲笔赘余/有视角或详略突变」的句子。',
    '',
    `【五、套话黑名单（绝对禁止出现以下任何空壳词）】`,
    `禁用词：${MODERN_CLICHE_BLACKLIST.join('、')}。凡含上述空话视为不合格。`,
    '',
    '【输出严格 JSON 格式】',
    '{',
    '  "themeId": "T1~T9 之一",',
    '  "themeName": "母题名称",',
    '  "emotionAxis": "所属情感轴",',
    '  "emotionShade": "精准情调刻度（非空话）",',
    '  "emotionWarning": "针对本篇的情感降维预警（如：严禁把人与自然答成热爱自然，应落到……）",',
    '  "annotations": [',
    '    {',
    '      "quote": "原文精确摘句（必须逐字出自原文）",',
    '      "anomalyCode": "R1~R9 之一",',
    '      "plainRewrite": "还原法第一步·替换：普通人会写的平白大白话",',
    '      "lossContrast": "还原法第二步·对比：替换后具体损失了什么（清点成分/承认矛盾/全篇比例）",',
    '      "naming": "还原法第三步·命名：给损失起名（术语作为结果而非起点）",',
    '      "threeCriteriaCheck": {',
    '        "nearMetaphor": "就近取譬说明（不满足留空）",',
    '        "lossIfRemoved": "拿掉后具体损失说明（不满足留空）",',
    '        "threeLayers": "三层不重复分析（不满足留空）"',
    '      }',
    '    }',
    '  ]',
    '}',
    rawText ? `\n【文章正文】\n${String(rawText).slice(0, 4000)}` : '\n请结合所附图片直接识别并完成精读分析。',
  ].join('\n');
}

/**
 * 解析现代文 AI / 免 API 返回的 JSON（同时兼容 V2.0 对象格式与旧版数组格式）
 */
export function parseModernScreenJson(rawText, now = Date.now()) {
  const res = parseTolerantJson(rawText, { expect: 'any', label: '现代文精读 JSON' });
  if (!res.ok) return { ok: false, error: res.error };
  const parsed = res.data;

  const rawAnns = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.annotations)
      ? parsed.annotations
      : Array.isArray(parsed.items)
        ? parsed.items
        : [];

  const annotations = rawAnns
    .map((a, idx) => normalizeModernAnnotation({ ...a, source: 'ai' }, now, idx))
    .filter((a) => a.quote);

  if (!annotations.length) {
    return { ok: false, error: '未解析到有效的原文批注句（annotations 为空）' };
  }

  const theme = !Array.isArray(parsed)
    ? normalizeModernThemeMeta({ id: parsed.themeId || parsed.theme?.id, name: parsed.themeName || parsed.theme?.name || (typeof parsed.theme === 'string' ? parsed.theme : '') })
    : null;

  const emotionSpectrum = !Array.isArray(parsed) && (parsed.emotionAxis || parsed.emotionShade || parsed.emotionWarning || parsed.emotionSpectrum)
    ? {
        axis: String(parsed.emotionAxis || parsed.emotionSpectrum?.axis || '').trim(),
        shade: String(parsed.emotionShade || parsed.emotionSpectrum?.shade || '').trim(),
        warning: String(
          parsed.emotionWarning
          || parsed.emotionSpectrum?.warning
          || parsed.emotionSpectrum?.taboo
          || parsed.emotionSpectrum?.forbidden
          || ''
        ).trim(),
      }
    : null;

  const clicheHits = new Set();
  for (const a of annotations) {
    detectModernCliches(`${a.lossContrast} ${a.naming} ${a.comment}`).forEach((w) => clicheHits.add(w));
  }

  return {
    ok: true,
    data: {
      theme,
      emotionSpectrum,
      annotations,
      clicheWarnings: [...clicheHits],
    },
  };
}

/* ---------------------- V2.1 文言文 5 大论证结构统一（彻底取代旧三体裁标签） ---------------------- */

export const CLASSICAL_STRUCTURE_MODELS = Object.freeze(
  CLASSICAL_ARGUMENT_STRUCTURES.map((s) =>
    Object.freeze({
      key: s.key,
      index: s.index,
      label: s.name,
      shortLabel: s.shortLabel,
      diagramName: s.diagramName,
      tags: s.readingFocus,
      roleLabels: s.roleLabels,
      hint: s.desc,
    })
  )
);

export const CLASSICAL_STRUCTURE_MAP = Object.freeze(
  Object.fromEntries(CLASSICAL_STRUCTURE_MODELS.map((m) => [m.key, m]))
);

/**
 * 仅从篇目显式字段（structureType / diagram.layout / structureModel / archetypeKey / genre）读取 5 大论证结构：
 * 彻底废除正则关键词乱猜与默认硬返回；未标注时诚实返回 null。
 */
export function inferClassicalStructureModel(passage = {}) {
  const candidates = [
    passage?.structureType,
    passage?.diagram?.layout,
    passage?.graph?.layout,
    passage?.structureModel,
    passage?.archetypeKey,
    passage?.genre,
  ];
  for (const c of candidates) {
    const raw = String(c || '').trim();
    if (!raw) continue;
    const key = normalizeClassicalStructureType(raw);
    if (key && CLASSICAL_STRUCTURE_MAP[key]) {
      return CLASSICAL_STRUCTURE_MAP[key];
    }
  }
  return null;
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

/**
 * 统一篇目标题展示格式化（同时作用于文言文与现代文的新旧数据、列表页与精读室顶栏）。
 *
 * 【书名号规则】
 * - 统一加中文书名号《》：已有《》不重复套双层；带（节选）时书名号只包篇名，如《送杨寘序》（节选）。
 * - 自动清除标题末尾可能残留的「·材料一」「·材料二」「（材料一）」「材料一」等后缀。
 * - 先做基础清洗（去 HTML 注释 / Markdown 标题号 / 前后分隔符与空白）。
 *
 * @param {string} rawTitle 原始篇名（可能来自旧存档或未清洗数据）
 * @param {{ clean?: boolean, fallback?: string }} [opts]
 * @returns {string} 规范化的带书名号篇名
 */
export function formatDisplayTitle(rawTitle, { clean = true, fallback = '未命名篇目' } = {}) {
  let s = String(rawTitle ?? '');
  if (clean) {
    s = s
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/^#{1,6}\s*/, '')
      .replace(/[\u00a0\u3000\s]+/g, ' ')
      .trim();
  }
  if (!s) return fallback;

  // 1. 清除尾部「材料一 / 材料二 / （材料一）/ ·材料一」等冗余后缀（书名号内/外均处理）
  s = s
    .replace(/[·•・\s]*[（(]\s*材料\s*[一二三四五六七八九十\d]+\s*[）)]\s*$/g, '')
    .replace(/[·•・\s]+材料\s*[一二三四五六七八九十\d]+\s*$/g, '')
    .replace(/[·•・\s]+$/g, '')
    .trim();

  // 2. 分离尾部「（节选）」「(节选)」「（节选/有删改）」等说明性后缀，书名号只包篇名主体
  let suffix = '';
  const suffixMatch = s.match(/[（(](?:节选|选段|有删改|节选自[^）)]*|选自[^）)]*)[）)]\s*$/);
  if (suffixMatch) {
    suffix = suffixMatch[0];
    s = s.slice(0, suffixMatch.index).trim();
  }

  // 3. 若篇名主体内已有《》（含整段已加书名号），剥离后统一重新包裹，避免双层
  s = s.replace(/^《/, '').replace(/》$/, '').trim();

  // 4. 统一加书名号（仅包篇名主体，后缀放在书名号外）
  if (s) s = `《${s}》`;
  if (suffix) s = `${s}${suffix.trim()}`;

  return s || fallback;
}

/**
 * 从篇目的结构化数据（`graph.nodes` / `graph.edges` / `paragraphs[].highlights`）中
 * 兜底提取「同结构照骨对比」4 维骨架，确保无需重录旧篇目也能填满对比表。
 * 仅当 `skeleton` / `boneProfile` / `thesis` / `thread` 等原始落盘字段缺失时才启用本兜底；
 * 每维独立兜底，绝不伪造截首尾句硬拼。
 *
 * 极简骨架提炼风硬规则：
 * 1. 破题立靶只输出 1 句无圆点精炼文本（≤28 字），严禁拆成「标题 + 长梗概」两条；
 * 2. 核心总论点只取 thesis 高亮原文句（≤36 字），不附加白话解释；
 * 3. 中段展开套路统一「短主干（括号关键词）」格式（每条 ≤32 字），彻底废除双重冒号套娃；
 * 4. 结尾落脚点用 `inferEndingLabel` 动态专属 4 字标签（绝不写死「归结警示」）。
 *
 * 每个维度返回**字符串数组 `string[]`**（每条是一个独立要点，渲染为分点列表）。
 */
export function extractClassicalSkeleton(passage = {}) {
  const graph = normalizeClassicalGraphV22(
    passage?.graph || passage?.diagram,
    inferClassicalStructureModel(passage)?.key || ''
  );
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const edges = Array.isArray(graph?.edges) ? graph.edges : [];

  // 收集段落级高亮标注（V2.2 paragraphs[].highlights，向下兼容 passage.highlights）
  const highlights = [];
  const rawParas = Array.isArray(passage?.paragraphs) ? passage.paragraphs : [];
  for (const p of rawParas) {
    if (p && Array.isArray(p.highlights)) {
      for (const hl of p.highlights) {
        if (hl && String(hl.quote || '').trim()) highlights.push(hl);
      }
    }
  }
  if (!highlights.length && Array.isArray(passage?.highlights)) {
    highlights.push(...passage.highlights.filter((hl) => hl && String(hl.quote || '').trim()));
  }

  const catOf = (hl) => normalizeClassicalHighlightCategory(hl?.category || hl?.role);
  const textOf = (hl) => String(hl?.quote || hl?.text || '').trim();

  // 节点按 paraIndex 升序排序（首节点 / 末节点判定用）
  const ordered = [...nodes].sort((a, b) => (Number(a.paraIndex) || 0) - (Number(b.paraIndex) || 0));
  const firstNode = ordered[0];
  const lastNode = ordered[ordered.length - 1];
  const nodeText = (n) =>
    [String(n?.title || '').trim(), String(n?.summary || '').trim()].filter(Boolean).join('：');

  /** 单句截断：按标点优先断句，整句超长才硬截；返回 ≤ max 字的干净单句 */
  const clipSentence = (raw, max) => {
    const s = String(raw || '').replace(/^\s*[•·●◦▪‣]\s*/, '').trim();
    if (!s) return '';
    if (s.length <= max) return s;
    const segs = s.split(/[。！？；;]/);
    let acc = '';
    for (const seg of segs) {
      const t = seg.trim();
      if (!t) continue;
      if ((acc + t).length > max) break;
      acc += (acc.endsWith('。') || acc.endsWith('！') || acc.endsWith('？') ? '' : '。') + t;
    }
    return acc ? acc.slice(0, max) : s.slice(0, max);
  };

  // 4-1 破题立靶：仅 1 句无圆点精炼文本（优先标题，其次 summary 首句压缩），严禁两条并列
  const opening = [];
  if (firstNode) {
    const t = clipSentence(firstNode.title || firstNode.summary, 28);
    if (t) opening.push(t);
  }

  // 4-2 核心总论点：取 thesis 高亮原文句（≤36 字），不附加白话解释、不拼多句
  const thesis = [];
  const thesisHit = highlights.find((hl) => catOf(hl) === 'thesis');
  if (thesisHit) {
    const t = clipSentence(textOf(thesisHit), 36);
    if (t) thesis.push(`核心句：${t}`);
  }
  if (!thesis.length) {
    const thesisNode = nodes.find((n) => /总论点|中心论点|立论/.test(String(n?.role || '')));
    if (thesisNode) {
      const t = clipSentence(thesisNode.title || thesisNode.summary, 36);
      if (t) thesis.push(`核心句：${t}`);
    }
  }
  if (!thesis.length && firstNode) {
    const t = clipSentence(firstNode.title || firstNode.summary, 36);
    if (t) thesis.push(`核心句：${t}`);
  }

  // 4-4 结尾落脚点：inferEndingLabel 动态专属 4 字标签（绝不写死「归结警示」）
  // 仅当存在结尾来源（conclusion 高亮或结尾节点）才产出，无数据时保持空，避免凭空造「归结收束」
  const ending = [];
  const conclHit = highlights.find((hl) => catOf(hl) === 'conclusion');
  const endingNode = nodes.find((n) => /归结|警示|回应|结论|讽今|升华|收束/.test(String(n?.role || '')));
  const endingSrcNode = endingNode || (lastNode && lastNode !== firstNode ? lastNode : null);
  if (conclHit || endingSrcNode) {
    const endingLabel = inferEndingLabel(endingSrcNode, passage);
    const endingTextRaw = conclHit ? textOf(conclHit) : (endingSrcNode ? nodeText(endingSrcNode) : '');
    const endingText = clipSentence(endingTextRaw, 28);
    ending.push(`${endingLabel || '归结收束'}：${endingText || '收束全文'}`);
  }

  // 4-3 中段展开套路：强制「短主干（括号关键词）」格式（每条 ≤32 字），废除双重冒号
  const middleNodes = ordered.filter((n) => n !== firstNode && n !== lastNode);
  const relationWords = edges
    .map((e) => String(e?.relation || '').trim())
    .filter((r) => r && /由事入理|总分|并列|对比|递进|因果|破立|层进|推演|分论点/.test(r));
  const uniqueRels = [...new Set(relationWords)];
  const middlePattern = [];
  // 从节点提取：主干压缩到 ≤8 字，括号内保留 edge 关系词或极简手法/人名关键词（≤18 字）
  middleNodes.forEach((n, i) => {
    const t = clipSentence(n.title || n.summary, 8);
    if (!t) return;
    const rel = uniqueRels[i] ? String(uniqueRels[i]).slice(0, 18) : '';
    const keyword = rel ? `（${rel}）` : '';
    middlePattern.push(`论据${i + 1}：${t}${keyword}`);
  });
  // 节点不足时，补充论据/论证标注要点（同样短主干 + 括号关键词）
  if (!middlePattern.length) {
    const evHls = highlights.filter((hl) => ['evidence', 'method', 'subThesis'].includes(catOf(hl)));
    evHls.forEach((hl, i) => {
      const cat = catOf(hl);
      const tag = cat === 'evidence' ? '史例' : cat === 'method' ? '论证' : '分论';
      const t = clipSentence(textOf(hl), 8);
      if (!t) return;
      middlePattern.push(`论据${i + 1}：${t}（${tag}）`);
    });
  }
  if (!middlePattern.length && uniqueRels.length) {
    middlePattern.push(`推演：${uniqueRels.join('→').slice(0, 24)}`);
  }

  return { opening, thesis, middlePattern, ending };
}

/**
 * 动态结尾定性函数：根据末节点 role/title 及文章主旨关键词精准匹配专属 4 字动作标签。
 * 铁律：绝不把非警示类文章错标成「归结警示」；兜底统一「归结收束」。
 *
 * 匹配优先级（由具体到一般）：
 * 1. 讽/今/朝/戒/覆辙/警示/劝/危/亡/弑 → 借古讽今 / 借史劝谏；
 * 2. 励/勉/赠/后学/师道/风气 → 赠文励学；
 * 3. 立场/决心/变法/不恤/明志 → 亮明立场；
 * 4. 琴/音/艺/审美/愈疾/感人/幽思/志趣/余韵/抒怀 → 由艺悟道 / 余韵抒怀；
 * 5. 呼应/点题/收束/总结/明理 → 收束明理 / 呼应点题；
 * 6. 兜底：归结收束。
 */
export function inferEndingLabel(node, entry = {}) {
  const nodeTextRaw = [String(node?.role || ''), String(node?.title || ''), String(node?.summary || '')]
    .filter(Boolean)
    .join(' ');
  const thesisRaw = String(entry?.thesis || entry?.thread || entry?.summary || '');

  const match = (text, re) => re.test(text);
  const any = (...res) => (text) => res.some((re) => re.test(text));

  const hasNode = any(/讽/, /今/, /朝/, /戒/, /覆辙/, /警示/, /劝/, /危/, /亡/, /弑/);
  const hasEncourage = any(/励/, /勉/, /赠/, /后学/, /师道/, /风气/);
  const hasStance = any(/立场/, /决心/, /变法/, /不恤/, /明志/);
  const hasArt = any(/琴/, /音/, /艺/, /审美/, /愈疾/, /感人/, /幽思/, /志趣/, /余韵/, /抒怀/);
  const hasClose = any(/呼应/, /点题/, /收束/, /总结/, /明理/);

  const scope = `${nodeTextRaw} ${thesisRaw}`;

  if (hasNode(scope)) {
    // 区分「借史劝谏」（侧重劝谏动作）与「借古讽今」（侧重以古讽今/以史为鉴）
    // 「谏/劝」为直接劝谏动作；「讽/今/朝/戒/覆辙/警示/危/亡/弑」为借古讽今/借史劝谏的警示基调
    return /劝|谏/.test(scope) ? '借史劝谏' : '借古讽今';
  }
  if (hasEncourage(scope)) return '赠文励学';
  if (hasStance(scope)) return '亮明立场';
  if (hasArt(scope)) {
    // 有明确「余韵/抒怀」倾向取「余韵抒怀」，否则「由艺悟道」
    return /余韵|抒怀|幽思|志趣/.test(scope) ? '余韵抒怀' : '由艺悟道';
  }
  if (hasClose(scope)) {
    return /点题|呼应/.test(scope) ? '呼应点题' : '收束明理';
  }

  // 兜底：从末节点 title 提取 4 字动词性短语，否则「归结收束」（绝不「归结警示」）
  const title4 = String(node?.title || '').trim().slice(0, 4);
  if (title4 && /[讽今劝谏励学立场悟道收束明理抒怀警示]/.test(title4)) {
    return title4;
  }
  return '归结收束';
}

/**
 * 读取文言篇目「同结构照骨对比」4 维骨架（破题立靶 / 核心总论点 / 中段展开套路 / 结尾落脚点）：
 * 优先读取 AI/免 API/用户已落盘的 `boneProfile` / `thesis` / `thread`；
 * 缺失时回退到 `extractClassicalSkeleton` 从 `graph` / `highlights` 兜底提取，
 * 确保旧篇目无需重录也能填满对比表 4 行。
 */
export function buildClassicalBoneProfile(passage = {}) {
  const model = inferClassicalStructureModel(passage);
  // 极简照骨骨架（skeleton）：AI 直接产出的极简骨架，优先直接渲染，绝不兜底补叙
  const skeleton = normalizeClassicalSkeleton(
    passage?.skeleton || passage?.structure?.skeleton || passage?.boneProfile?.skeleton
  );
  const saved = passage?.boneProfile && typeof passage.boneProfile === 'object' ? passage.boneProfile : {};
  const fallback = extractClassicalSkeleton(passage);

  // 每维优先读落盘字段（字符串）或兜底数组，统一归一化为 string[] 分点数组
  const asPoints = (savedVal, fallbackVal, labelPrefix = '') => {
    if (savedVal && String(savedVal).trim()) return [String(savedVal).trim()];
    const arr = Array.isArray(fallbackVal) ? fallbackVal : [fallbackVal].filter(Boolean);
    return arr.map((s) => String(s || '').trim()).filter(Boolean);
  };

  // skeleton 存在时：opening/thesis 直接用、development 拆条、ending 用 label+text 拼一句（专属 4 字标签）
  const opening = skeleton?.opening
    ? [skeleton.opening]
    : asPoints(saved.opening, fallback.opening);
  const thesis = skeleton?.thesis
    ? [`核心句：${skeleton.thesis}`]
    : asPoints(saved.thesis || passage?.thesis, fallback.thesis);
  const middlePattern = skeleton && Array.isArray(skeleton.development) && skeleton.development.length
    ? skeleton.development
    : asPoints(saved.middlePattern, fallback.middlePattern);
  const ending = skeleton?.ending && (skeleton.ending.label || skeleton.ending.text)
    ? [`${skeleton.ending.label || '归结收束'}：${skeleton.ending.text || '收束全文'}`]
    : asPoints(saved.ending, fallback.ending);

  const thread = String(passage?.thread || passage?.summary || '').trim();
  const hasData = Boolean(opening.length || thesis.length || middlePattern.length || ending.length);

  // 作者/出处：取 source 首段（作者名或书名），用于表头副标题
  const cleanSrc = cleanClassicalDisplaySource(passage?.source || '');
  const authorPart = cleanSrc ? cleanSrc.split(/[·・\s/]/).map((s) => s.trim()).filter(Boolean)[0] || '' : '';
  const structureShort = model?.shortLabel || model?.diagramName || '';

  return {
    passageId: passage.id || '',
    title: formatDisplayTitle(cleanClassicalDisplayTitle(passage.title || '未命名篇目')),
    author: authorPart,
    structureShort,
    model,
    hasData,
    opening,
    thesis,
    middlePattern,
    ending,
    thread,
    stageTags: model?.tags || [],
  };
}

/**
 * 规范化 AI 输出的极简照骨骨架 `skeleton` 对象（可选字段，严格规整，任何越界都优雅降级）：
 * - 输入 `{ opening, thesis, development[], ending: { label, text } }`；
 * - `opening` / `thesis` / `ending.text` 为字符串，超长时按红线截断（不硬编码原值）；
 * - `development` 归一化为 `string[]`；
 * - `ending.label` 为 4 字收尾动作标签，**严禁默认写死「归结警示」**——若 AI 未给 label，则返回空字符串，
 *   由下游按结构类型与结尾语义推导专属动作，而不是硬填「归结警示」。
 * - 任何字段缺失/类型错误时返回 `null`（表示无可信骨架，回退兜底提取）。
 */
export function normalizeClassicalSkeleton(raw = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const clamp = (v, max) => {
    const s = String(v || '').trim();
    return s.length > max ? s.slice(0, max) : s;
  };
  const opening = clamp(raw.opening, 28);
  const thesis = clamp(raw.thesis, 32);
  const development = (Array.isArray(raw.development) ? raw.development : [])
    .map((d) => clamp(d, 30))
    .filter(Boolean);
  const rawEnding = raw.ending && typeof raw.ending === 'object' && !Array.isArray(raw.ending) ? raw.ending : {};
  // 结尾动作标签：仅接受 2~4 字的非「归结警示」专属标签；AI 若硬填「归结警示」则视为无效并清空，交下游推导。
  const labelRaw = clamp(rawEnding.label, 4);
  const endingLabel = /归结警示|归结|警示/.test(labelRaw) ? '' : labelRaw;
  const endingText = clamp(rawEnding.text, 25);

  const hasAny = Boolean(opening || thesis || development.length || endingLabel || endingText);
  if (!hasAny) return null;

  return {
    opening,
    thesis,
    development,
    ending: {
      label: endingLabel,
      text: endingText,
    },
  };
}

/** 构造横向「同结构照骨对比」4 行结构矩阵（每单元格为 string[] 分点数组） */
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
      cells: profiles.map((pf) => {
        const arr = Array.isArray(pf[dim.key]) ? pf[dim.key].filter(Boolean) : [];
        return {
          passageId: pf.passageId,
          title: pf.title,
          points: arr.length ? arr : ['—'],
        };
      }),
    })),
  };
}

function splitClassicalSentences(layerText) {
  return (String(layerText || '').match(/[^。！？]+[。！？]?/g) || [String(layerText || '')])
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * V2.0 句级语义标注（宁缺毋滥版）：
 * 彻底删除通用正则涂色与强行把首句涂成核心骨架的假逻辑。
 * 仅当传入了真实 AI/免 API/用户标注（`annotations`）时按真实标注着色；否则一律返回中性原文句（`role: 'normal'`, `isCoreSkeleton: false`）。
 */
export function classifyLayerSentencesTriColor(layerText, savedAnnotations = null) {
  const sents = splitClassicalSentences(layerText);
  const annList = Array.isArray(savedAnnotations) ? savedAnnotations : [];
  return sents.map((text, idx) => {
    const hit = annList.find(
      (a) => a && (a.index === idx || (a.quote && text.includes(a.quote)) || (a.text && text === a.text))
    );
    const role = hit && ['thesis', 'evidence', 'hinge'].includes(hit.role) ? hit.role : 'normal';
    return { index: idx, text, role };
  });
}

export function annotateClassicalLayerSentences(
  layerText,
  { annotations = null } = {}
) {
  const sents = splitClassicalSentences(layerText);
  const annList = Array.isArray(annotations) ? annotations : [];

  return sents.map((text, idx) => {
    const hit = annList.find(
      (a) => a && (a.index === idx || (a.quote && text.includes(a.quote)) || (a.text && text === a.text))
    );
    if (hit) {
      const role = ['thesis', 'evidence', 'hinge'].includes(hit.role) ? hit.role : 'normal';
      return {
        index: idx,
        text,
        role,
        linkCapsule: String(hit.linkCapsule || '').trim(),
        isCoreSkeleton: Boolean(hit.isCoreSkeleton),
        skeletonPrefix: String(hit.skeletonPrefix || '').trim(),
        skeletonCapsule: String(hit.skeletonCapsule || '').trim(),
      };
    }
    return {
      index: idx,
      text,
      role: 'normal',
      linkCapsule: '',
      isCoreSkeleton: false,
      skeletonPrefix: '',
      skeletonCapsule: '',
    };
  });
}

const HL_STRIP_SPACE_NOTE_RE = /[\s\u3000①②③④⑤⑥⑦⑧⑨⑩⑪⑫“”""''‘’「」『』]/;
const HL_STRIP_ALL_PUNCT_RE = /[\s\u3000①②③④⑤⑥⑦⑧⑨⑩⑪⑫“”""''‘’「」『』，。！？；：、（）()《》【】\[\]—…·,.!?;:\-]/;

/** 构建归一化字符流与原文坐标反映射表（跳过匹配 skipRe 的字符及 [注]/[1] 角标） */
function buildNormalizedIndexMap(text, skipRe) {
  const chars = [];
  const origIdx = [];
  const len = text.length;
  for (let i = 0; i < len; i++) {
    // 跳过如 [注]、[1]、[②] 等内联角标
    if (text[i] === '[') {
      const close = text.indexOf(']', i + 1);
      if (close > i && close - i <= 4 && /^\[(?:注|\d{1,2}|[①-⑩])\]$/.test(text.slice(i, close + 1))) {
        i = close;
        continue;
      }
    }
    const ch = text[i];
    if (skipRe.test(ch)) continue;
    chars.push(ch);
    origIdx.push(i);
  }
  return { norm: chars.join(''), origIdx };
}

/** 3 级高容错原文子串定位：精确匹配 → 去空白/引号/①②注释号反映射 → 去标点归一化反映射 */
function locateTolerantQuoteSpan(paraText, rawQuote) {
  const text = String(paraText || '');
  const quote = String(rawQuote || '').trim();
  if (!text || !quote) return null;

  // Tier 0: 省略号跨句兜底 —— AI 偶发把「开头句……结尾句」写成一整条 quote 时，
  // 分别定位开头句起点与结尾句终点，把这段完整区间精准标亮（绝不整条丢弃）。
  const ellipsisParts = quote.split(/[.。]{3,}|…{1,3}|…|\.\.\./);
  if (ellipsisParts.length > 1) {
    const head = ellipsisParts[0].trim();
    const tail = ellipsisParts[ellipsisParts.length - 1].trim();
    if (head && tail) {
      const headSpan = locateTolerantQuoteSpan(text, head);
      const tailSpan = locateTolerantQuoteSpan(text, tail);
      if (headSpan && tailSpan && tailSpan.end >= headSpan.start) {
        // 结尾句从 head 之后开始向后查找，确保 tail 起点不早于 head 起点
        const tailAfterHead = locateTolerantQuoteSpan(text.slice(headSpan.start), tail);
        const tailStart = tailAfterHead ? headSpan.start + tailAfterHead.start : tailSpan.start;
        const tailEnd = tailAfterHead ? headSpan.start + tailAfterHead.end : tailSpan.end;
        if (tailEnd > headSpan.start) {
          return { start: headSpan.start, end: tailEnd, tier: 0, ellipsis: true };
        }
      }
    }
  }

  // Tier 1: 原文精确连续匹配
  const exactIdx = text.indexOf(quote);
  if (exactIdx >= 0) {
    return { start: exactIdx, end: exactIdx + quote.length, tier: 1 };
  }

  // Tier 2: 剥离空白、中英文引号与 ①② 注释号后匹配并反映射回原文坐标
  const t2 = buildNormalizedIndexMap(text, HL_STRIP_SPACE_NOTE_RE);
  const q2 = buildNormalizedIndexMap(quote, HL_STRIP_SPACE_NOTE_RE).norm;
  if (q2.length >= 2) {
    const pos2 = t2.norm.indexOf(q2);
    if (pos2 >= 0) {
      const start = t2.origIdx[pos2];
      let end = t2.origIdx[pos2 + q2.length - 1] + 1;
      if (end < text.length && /[。！？；，、”’」』]/.test(text[end]) && /[。！？；，、”’」』]$/.test(quote)) {
        end += 1;
      }
      return { start, end, tier: 2 };
    }
  }

  // Tier 3: 剥离标点、空白、引号与 ①② 注释号后匹配并反映射回原文坐标
  const t3 = buildNormalizedIndexMap(text, HL_STRIP_ALL_PUNCT_RE);
  const q3 = buildNormalizedIndexMap(quote, HL_STRIP_ALL_PUNCT_RE).norm;
  if (q3.length >= 2) {
    const pos3 = t3.norm.indexOf(q3);
    if (pos3 >= 0) {
      const start = t3.origIdx[pos3];
      let end = t3.origIdx[pos3 + q3.length - 1] + 1;
      // 若原文紧跟句末标点且原 quote 也以标点收尾，一并囊括以保持视觉整洁
      if (end < text.length && /[。！？；”’」』]/.test(text[end])) {
        end += 1;
      }
      return { start, end, tier: 3 };
    }
  }

  return null;
}

/**
 * V2.2 五色高亮配色映射（统一标准语文身份 → 视觉色调）：
 * - thesis / conclusion → green（总论点 / 归结警示）
 * - subThesis           → amber（分论点）
 * - evidence            → sand（论据·史例 / 事例 / 引证）
 * - method              → violet（论证·对比 / 比喻 / 假设 / 道理）
 * - logicWord           → blue（逻辑词·因果 / 转折 / 递进 / 设问 / 并列 / 假设）
 */
export function resolveHighlightColorClass(categoryOrRole) {
  const cat = normalizeClassicalHighlightCategory(categoryOrRole);
  // 4 色系：总论点/分论点/归结 → green；论据 → amber；论证方法 → purple；逻辑词 → blue
  if (cat === 'thesis' || cat === 'subThesis' || cat === 'conclusion') return 'green';
  if (cat === 'evidence') return 'amber';
  if (cat === 'method') return 'purple';
  if (cat === 'logicWord') return 'blue';
  return 'green';
}

/**
 * V2.2 高容错原文子串高亮匹配引擎（支持 5 色身份高亮与忽略标点/空白/①②③注释号精确反映射）：
 * - 先精确匹配 `quote`，若因标点/引号/空白/注释号（①②③）微差未命中，自动归一化并反映射回原文坐标；
 * - 兼容 V2.2 `{ quote, category, badge }` 与旧 V2.1 `{ quote, role, tag }`；
 * - 若传入 `thesisQuote`，自动确保总论点句 100% 标绿；
 * - 返回按原文顺序切分的非重叠片段流（拼接全部 `tok.text` 100% 还原原文，零丢字）。
 */
export function matchHighlightSpans(paraText, highlights = [], { thesisQuote = '' } = {}) {
  const text = String(paraText || '');
  if (!text) return [];

  const toColorRole = (cat, rawRole) => {
    if (cat === 'evidence' || rawRole === 'evidence') return 'evidence';
    if (cat === 'logicWord' || rawRole === 'hinge') return 'hinge';
    if (cat === 'thesis' || cat === 'subThesis' || cat === 'conclusion') return 'thesis';
    if (cat === 'method') return 'method';
    return 'normal';
  };

  const defaultBadgeForCat = (cat) => {
    if (cat === 'thesis') return '总论点';
    if (cat === 'conclusion') return '归结警示';
    if (cat === 'subThesis') return '分论点';
    if (cat === 'evidence') return '论据';
    if (cat === 'method') return '论证';
    if (cat === 'logicWord') return '逻辑词';
    return '';
  };

  const candidates = [];
  const rawList = Array.isArray(highlights) ? highlights : [];
  rawList.forEach((hl, i) => {
    if (!hl || typeof hl !== 'object') return;
    const quote = String(hl.quote || hl.text || '').trim();
    if (!quote) return;
    const span = locateTolerantQuoteSpan(text, quote);
    if (!span) return;
    const category = normalizeClassicalHighlightCategory(hl.category || hl.role || 'thesis');
    const role = String(hl.role || (category === 'logicWord' ? 'hinge' : category)).trim();
    const colorClass = resolveHighlightColorClass(category);
    const colorRole = toColorRole(category, role);
    const targetField = ['corePoint', 'method', 'hinge'].includes(hl.targetField)
      ? hl.targetField
      : (colorRole === 'evidence' || colorRole === 'method' ? 'method' : colorRole === 'hinge' ? 'hinge' : 'corePoint');
    const isSkeleton = typeof hl.isSkeleton === 'boolean'
      ? hl.isSkeleton
      : typeof hl.isCoreSkeleton === 'boolean'
        ? hl.isCoreSkeleton
        : (category === 'thesis' || category === 'subThesis' || category === 'conclusion');
    const badge = String(hl.badge || hl.tag || hl.linkCapsule || hl.label || defaultBadgeForCat(category)).trim();
    candidates.push({
      start: span.start,
      end: span.end,
      tier: span.tier,
      priority: category === 'thesis' ? 4 : category === 'conclusion' ? 3 : isSkeleton ? 2 : 1,
      highlight: {
        id: String(hl.id || `hl-${i + 1}`).trim(),
        quote,
        category,
        colorClass,
        badge,
        role,
        colorRole,
        tag: badge,
        targetField,
        isSkeleton,
      },
    });
  });

  // 确保总论点原句在本段内 100% 被标中为 thesis + green
  const cleanThesis = String(thesisQuote || '').trim();
  if (cleanThesis) {
    const tSpan = locateTolerantQuoteSpan(text, cleanThesis);
    if (tSpan) {
      const alreadyCovered = candidates.some(
        (c) => c.start <= tSpan.start && c.end >= tSpan.end && c.highlight.colorRole === 'thesis'
      );
      if (!alreadyCovered) {
        candidates.push({
          start: tSpan.start,
          end: tSpan.end,
          tier: tSpan.tier,
          priority: 5,
          highlight: {
            id: 'hl-thesis-main',
            quote: cleanThesis,
            category: 'thesis',
            colorClass: 'green',
            badge: '总论点',
            role: 'thesis',
            colorRole: 'thesis',
            tag: '总论点',
            targetField: 'corePoint',
            isSkeleton: true,
          },
        });
      }
    }
  }

  if (!candidates.length) {
    return [{ kind: 'text', start: 0, end: text.length, text }];
  }

  // 按起点升序、优先级降序、长度降序选出无重叠高亮区间
  candidates.sort((a, b) => a.start - b.start || b.priority - a.priority || (b.end - b.start) - (a.end - a.start));
  const accepted = [];
  let cursor = 0;
  for (const c of candidates) {
    if (c.start < cursor) {
      // 若更高优先级总论点与前面短片段重叠，尝试替换或跳过
      const prev = accepted[accepted.length - 1];
      if (prev && c.priority > prev.priority && c.start <= prev.start && c.end >= prev.end) {
        accepted[accepted.length - 1] = c;
        cursor = c.end;
      }
      // V2.3.4 防丢兜底：完全嵌套在前一已接受区间内部的短片段（如逻辑词「虽」落在分论点句内）
      // 不再静默丢弃，而是把父区间在嵌套片段边界处拆开，保证短片段独立成条、父区间其余部分仍保留。
      else if (prev && c.start >= prev.start && c.end <= prev.end && c.start < prev.end) {
        const head = { ...prev, end: c.start };
        const tail = { ...prev, start: c.end };
        accepted.pop();
        // 仅保留含真实汉字（非纯标点/空白）的碎片，避免拆分出「，」「。」等无意义残片
        const hasCjk = (s) => /[\u4e00-\u9fff]/.test(text.slice(s.start, s.end));
        if (head.end > head.start && hasCjk(head)) accepted.push(head);
        accepted.push(c);
        if (tail.end > tail.start && hasCjk(tail)) accepted.push(tail);
        cursor = tail.end > tail.start ? tail.end : c.end;
      }
      continue;
    }
    accepted.push(c);
    cursor = c.end;
  }

  // 嵌套拆分后 accepted 可能不再按起点严格有序，切分前重新按起点升序排列
  accepted.sort((a, b) => a.start - b.start);

  const tokens = [];
  let pos = 0;
  for (const seg of accepted) {
    if (seg.start > pos) {
      tokens.push({ kind: 'text', start: pos, end: seg.start, text: text.slice(pos, seg.start) });
    }
    tokens.push({
      kind: 'highlight',
      start: seg.start,
      end: seg.end,
      text: text.slice(seg.start, seg.end),
      highlight: seg.highlight,
    });
    pos = seg.end;
  }
  if (pos < text.length) {
    tokens.push({ kind: 'text', start: pos, end: text.length, text: text.slice(pos) });
  }
  return tokens;
}

/**
 * 段落标题：仅使用已落盘/AI 标注的段旨标题；彻底删除按段落位置硬贴「开篇定调/收束升华/史例分证」的假标题。
 * @param {number} [paraNo] 段号（多材料时按材料内序号从 1 重新起算，缺省退回 layerIndex + 1）
 */
export function deriveClassicalParagraphTitle(_layerText, layerIndex, _totalLayers, passage = {}, paraNo = null) {
  const n = Number.isFinite(Number(paraNo)) && Number(paraNo) > 0 ? Number(paraNo) : layerIndex + 1;
  const customTitle = String(passage?.layerTitles?.[layerIndex] || '').trim();
  return customTitle ? `第${n}段 · ${customTitle}` : `第${n}段`;
}

/**
 * 多材料段落编号：每遇到一份新的材料眉标（材料一 / 【甲】 / 甲）就把段号归零重置，
 * 确保材料二严格从「第 1 段」重新起算，而不是接着材料一继续数成「第 5 段」。
 * @param {Array<{kind:string, subKind?:string, layerIndex?:number, paraIndex?:number}>} blocks
 * @returns {Map<number, number>} key = layerIndex / paraIndex，value = 材料内 1 起段号
 */
export function computeClassicalParagraphNumbers(blocks) {
  const map = new Map();
  let n = 0;
  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (!b) continue;
    if (b.kind === 'banner') {
      if (b.subKind === 'material') n = 0;
      continue;
    }
    if (b.kind !== 'prose' && b.kind !== 'layer') continue;
    n += 1;
    const key = Number.isFinite(Number(b.layerIndex)) ? Number(b.layerIndex)
      : (Number.isFinite(Number(b.paraIndex)) ? Number(b.paraIndex) : null);
    if (key != null && !map.has(key)) map.set(key, n);
  }
  return map;
}


function trimShort(str, max = 38) {
  const s = String(str || '').replace(/^[「“]|["」]$/g, '').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/**
 * 规范化文言文真实语义有向图（argumentGraph）：
 * 仅接受含真实节点 `nodes` 与合法语义边 `edges` 的图谱，绝不凭段落顺序伪造连线。
 */
export function normalizeArgumentGraph(rawGraph) {
  if (!rawGraph || typeof rawGraph !== 'object') return null;
  const rawNodes = Array.isArray(rawGraph.nodes) ? rawGraph.nodes : [];
  const nodes = [];
  const idSet = new Set();
  for (let i = 0; i < rawNodes.length; i += 1) {
    const n = rawNodes[i];
    if (!n || typeof n !== 'object') continue;
    const id = String(n.id || `n${i + 1}`).trim();
    const label = String(n.label || n.title || '').trim();
    if (!id || !label || idSet.has(id)) continue;
    idSet.add(id);
    const layerIndex = Number.isFinite(Number(n.layerIndex)) ? Math.max(0, Math.round(Number(n.layerIndex))) : 0;
    nodes.push({
      id,
      label,
      type: String(n.type || 'node').trim() || 'node',
      layerIndex,
    });
  }
  if (!nodes.length) return null;

  const rawEdges = Array.isArray(rawGraph.edges) ? rawGraph.edges : [];
  const edges = [];
  const edgeDedup = new Set();
  for (const e of rawEdges) {
    if (!e || typeof e !== 'object') continue;
    const from = String(e.from || e.source || '').trim();
    const to = String(e.to || e.target || '').trim();
    const relRaw = String(e.relation || e.label || '').trim();
    if (!from || !to || from === to || !idSet.has(from) || !idSet.has(to)) continue;
    const relation = CLASSICAL_GRAPH_RELATIONS.find((r) => relRaw.includes(r)) || relRaw;
    if (!relation) continue;
    const key = `${from}->${to}:${relation}`;
    if (edgeDedup.has(key)) continue;
    edgeDedup.add(key);
    edges.push({ from, to, relation });
  }
  return { nodes, edges };
}

/**
 * 动态拓扑布局 SVG 有向图渲染器：
 * 彻底取代旧版写死的 3 张固定分叉/汇聚 SVG；
 * 根据 `argumentGraph.nodes` 与 `argumentGraph.edges` 动态计算拓扑层级、节点坐标、有向折线/贝塞尔连线与真实语义关系胶囊。
 */
export function buildDirectedArgumentGraphSvg(argumentGraph) {
  const graph = normalizeArgumentGraph(argumentGraph);
  if (!graph || !graph.nodes.length) return '';

  const { nodes, edges } = graph;
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const inDeg = new Map(nodes.map((n) => [n.id, 0]));
  const adj = new Map(nodes.map((n) => [n.id, []]));

  for (const e of edges) {
    adj.get(e.from)?.push(e.to);
    inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
  }

  // Kahn 拓扑分层（带环路安全兜底，按最长路径分配层级）
  const levelMap = new Map();
  const queue = [];
  for (const n of nodes) {
    if ((inDeg.get(n.id) || 0) === 0) {
      levelMap.set(n.id, 0);
      queue.push(n.id);
    }
  }
  if (!queue.length) {
    levelMap.set(nodes[0].id, 0);
    queue.push(nodes[0].id);
  }
  const visitedOrder = [];
  while (queue.length) {
    const cur = queue.shift();
    visitedOrder.push(cur);
    const curLv = levelMap.get(cur) || 0;
    for (const nxt of adj.get(cur) || []) {
      const nextLv = Math.max(levelMap.get(nxt) ?? 0, curLv + 1);
      levelMap.set(nxt, nextLv);
      const deg = (inDeg.get(nxt) || 1) - 1;
      inDeg.set(nxt, deg);
      if (deg <= 0 && !visitedOrder.includes(nxt) && !queue.includes(nxt)) {
        queue.push(nxt);
      }
    }
  }
  // 未访问到的孤立/环内节点按 layerIndex 排入对应层
  for (const n of nodes) {
    if (!levelMap.has(n.id)) {
      levelMap.set(n.id, Math.max(0, n.layerIndex || 0));
    }
  }

  // 按层级分组
  const rowsMap = new Map();
  for (const n of nodes) {
    const lv = levelMap.get(n.id) || 0;
    if (!rowsMap.has(lv)) rowsMap.set(lv, []);
    rowsMap.get(lv).push(n);
  }
  const levels = [...rowsMap.keys()].sort((a, b) => a - b);

  const nodeW = 176;
  const nodeH = 54;
  const gapX = 38;
  const gapY = 66;
  const padX = 28;
  const padY = 24;

  const maxCols = Math.max(1, ...levels.map((lv) => rowsMap.get(lv).length));
  const svgW = Math.max(460, padX * 2 + maxCols * nodeW + Math.max(0, maxCols - 1) * gapX);
  const svgH = Math.max(160, padY * 2 + levels.length * nodeH + Math.max(0, levels.length - 1) * gapY);

  const posMap = new Map();
  levels.forEach((lv, rIdx) => {
    const rowNodes = rowsMap.get(lv);
    const rowW = rowNodes.length * nodeW + Math.max(0, rowNodes.length - 1) * gapX;
    const startX = (svgW - rowW) / 2;
    const y = padY + rIdx * (nodeH + gapY);
    rowNodes.forEach((n, cIdx) => {
      const x = startX + cIdx * (nodeW + gapX);
      posMap.set(n.id, { x, y, cx: x + nodeW / 2, cy: y + nodeH / 2, row: rIdx });
    });
  });

  const REL_COLORS = {
    转折: { stroke: '#C84B31', bg: '#FDF0EE', fg: '#A3331C' },
    对比: { stroke: '#B57C2A', bg: '#FBF3E0', fg: '#9A5B13' },
    因果: { stroke: '#1D4D3C', bg: '#EBF4EE', fg: '#153A2D' },
    递进: { stroke: '#2B5B84', bg: '#E8F1FA', fg: '#20486A' },
    并列: { stroke: '#5A8573', bg: '#EDF3EF', fg: '#1D4D3C' },
    映衬: { stroke: '#7D4E7A', bg: '#F6EEF5', fg: '#62385F' },
    伏笔: { stroke: '#6B5E4B', bg: '#F5EFE4', fg: '#534736' },
  };

  const TYPE_STYLES = {
    thesis: { fill: '#EBF4EE', stroke: '#1D4D3C', strokeW: 2 },
    conclusion: { fill: '#EBF4EE', stroke: '#1D4D3C', strokeW: 2 },
    turning: { fill: '#FDF0EE', stroke: '#C84B31', strokeW: 1.6 },
    event: { fill: '#FBF3E0', stroke: '#B57C2A', strokeW: 1.5 },
    evidence: { fill: '#FCFBF9', stroke: '#B57C2A', strokeW: 1.4 },
    character: { fill: '#E8F1FA', stroke: '#2B5B84', strokeW: 1.5 },
    node: { fill: '#FCFBF9', stroke: '#5A8573', strokeW: 1.4 },
  };

  const wrapLabel = (txt, maxPerLine = 11) => {
    const clean = String(txt || '').trim();
    if (clean.length <= maxPerLine) return [clean];
    const line1 = clean.slice(0, maxPerLine);
    const rest = clean.slice(maxPerLine);
    const line2 = rest.length > maxPerLine ? `${rest.slice(0, maxPerLine - 1)}…` : rest;
    return [line1, line2];
  };

  const edgeSvgs = edges
    .map((e, idx) => {
      const p1 = posMap.get(e.from);
      const p2 = posMap.get(e.to);
      if (!p1 || !p2) return '';
      const style = REL_COLORS[e.relation] || { stroke: '#5A8573', bg: '#EDF3EF', fg: '#1D4D3C' };
      const sameRow = p1.row === p2.row;
      const goingDown = p2.cy >= p1.cy;
      let pathD = '';
      let mx = 0;
      let my = 0;

      if (sameRow) {
        const leftToRight = p2.cx >= p1.cx;
        const sx = leftToRight ? p1.x + nodeW : p1.x;
        const ex = leftToRight ? p2.x : p2.x + nodeW;
        const sy = p1.cy;
        const ey = p2.cy;
        const arcY = sy - 22;
        mx = (sx + ex) / 2;
        my = arcY - 2;
        pathD = `M ${sx} ${sy} Q ${mx} ${arcY} ${ex} ${ey}`;
      } else {
        const sx = p1.cx;
        const sy = goingDown ? p1.y + nodeH : p1.y;
        const ex = p2.cx;
        const ey = goingDown ? p2.y : p2.y + nodeH;
        const midY = (sy + ey) / 2;
        mx = (sx + ex) / 2 + (idx % 2 === 0 ? 0 : 8);
        my = midY;
        pathD = `M ${sx} ${sy} C ${sx} ${midY}, ${ex} ${midY}, ${ex} ${ey}`;
      }

      const relText = escapeHTML(e.relation);
      const pillW = Math.max(36, e.relation.length * 12 + 14);
      const pillH = 20;
      return `
        <g class="cn-dag-edge" data-from="${escapeHTML(e.from)}" data-to="${escapeHTML(e.to)}" data-relation="${relText}">
          <path d="${pathD}" fill="none" stroke="${style.stroke}" stroke-width="1.8" marker-end="url(#cn-dag-arrow)"/>
          <rect x="${(mx - pillW / 2).toFixed(1)}" y="${(my - pillH / 2).toFixed(1)}" width="${pillW}" height="${pillH}" rx="10" fill="${style.bg}" stroke="${style.stroke}" stroke-width="1"/>
          <text x="${mx.toFixed(1)}" y="${(my + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="${style.fg}">${relText}</text>
        </g>`;
    })
    .join('');

  const nodeSvgs = nodes
    .map((n) => {
      const p = posMap.get(n.id);
      if (!p) return '';
      const st = TYPE_STYLES[n.type] || TYPE_STYLES.node;
      const lines = wrapLabel(n.label, 12);
      const textSvg =
        lines.length === 1
          ? `<text x="${p.cx.toFixed(1)}" y="${(p.cy + 4).toFixed(1)}" text-anchor="middle" font-size="12.5" font-weight="600" fill="#1C2621">${escapeHTML(lines[0])}</text>`
          : `<text x="${p.cx.toFixed(1)}" y="${(p.cy - 4).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="600" fill="#1C2621">${escapeHTML(lines[0])}</text>
             <text x="${p.cx.toFixed(1)}" y="${(p.cy + 13).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="600" fill="#1C2621">${escapeHTML(lines[1])}</text>`;
      return `
        <g class="cn-dag-node" data-testid="cn-dag-node" data-node-id="${escapeHTML(n.id)}" data-layer-idx="${n.layerIndex}" role="button" tabindex="0" style="cursor:pointer">
          <rect x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}" width="${nodeW}" height="${nodeH}" rx="10" fill="${st.fill}" stroke="${st.stroke}" stroke-width="${st.strokeW}"/>
          ${textSvg}
        </g>`;
    })
    .join('');

  return `<svg class="cn-dag-svg" data-testid="cn-argument-graph-svg" viewBox="0 0 ${svgW} ${svgH}" width="100%" role="img" aria-label="文言文真实语义结构网图">
    <defs>
      <marker id="cn-dag-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#5A8573"/>
      </marker>
    </defs>
    <g class="cn-dag-edges">${edgeSvgs}</g>
    <g class="cn-dag-nodes">${nodeSvgs}</g>
  </svg>`;
}

function buildDiagramDownArrowSvg(label = '') {
  const lblHtml = label
    ? `<span class="cn-diag-arrow-pill">${escapeHTML(label)}</span>`
    : '';
  return `<div class="cn-diag-conn is-down" aria-hidden="true">
    <svg viewBox="0 0 120 26" width="120" height="26" preserveAspectRatio="xMidYMid meet">
      <line x1="60" y1="0" x2="60" y2="20" stroke="#7A8F84" stroke-width="1.6"/>
      <path d="M55 15 L60 23 L65 15" fill="none" stroke="#7A8F84" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>${lblHtml}
  </div>`;
}

function buildDiagramForkArrowSvg(branchCount = 2) {
  const n = Math.max(2, Math.min(3, branchCount));
  if (n === 3) {
    return `<div class="cn-diag-conn is-fork" aria-hidden="true">
      <svg viewBox="0 0 360 32" width="100%" height="32" preserveAspectRatio="none">
        <path d="M180 0 V13 M60 13 H300 M60 13 V26 M180 13 V26 M300 13 V26" fill="none" stroke="#7A8F84" stroke-width="1.6"/>
        <path d="M55 21 L60 28 L65 21 M175 21 L180 28 L185 21 M295 21 L300 28 L305 21" fill="none" stroke="#7A8F84" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </div>`;
  }
  return `<div class="cn-diag-conn is-fork" aria-hidden="true">
    <svg viewBox="0 0 360 32" width="100%" height="32" preserveAspectRatio="none">
      <path d="M180 0 V13 M90 13 H270 M90 13 V26 M270 13 V26" fill="none" stroke="#7A8F84" stroke-width="1.6"/>
      <path d="M85 21 L90 28 L95 21 M265 21 L270 28 L275 21" fill="none" stroke="#7A8F84" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  </div>`;
}

function buildDiagramConvergeArrowSvg(branchCount = 2) {
  const n = Math.max(2, Math.min(3, branchCount));
  if (n === 3) {
    return `<div class="cn-diag-conn is-converge" aria-hidden="true">
      <svg viewBox="0 0 360 32" width="100%" height="32" preserveAspectRatio="none">
        <path d="M60 0 V13 M180 0 V13 M300 0 V13 M60 13 H300 M180 13 V26" fill="none" stroke="#7A8F84" stroke-width="1.6"/>
        <path d="M175 21 L180 28 L185 21" fill="none" stroke="#7A8F84" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </div>`;
  }
  return `<div class="cn-diag-conn is-converge" aria-hidden="true">
    <svg viewBox="0 0 360 32" width="100%" height="32" preserveAspectRatio="none">
      <path d="M90 0 V13 M270 0 V13 M90 13 H270 M180 13 V26" fill="none" stroke="#7A8F84" stroke-width="1.6"/>
      <path d="M175 21 L180 28 L185 21" fill="none" stroke="#7A8F84" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  </div>`;
}

function renderDiagramNodeCard(node, { variant = 'neutral', activeParaIndex = -1, extraClass = '' } = {}) {
  if (!node) return '';
  const pIdx = Number(node.paraIndex) || 1;
  const isAct = activeParaIndex > 0 && activeParaIndex === pIdx;
  const tagText = String(node.tag || '').trim();
  const titleText = String(node.title || '').trim();
  const subText = String(node.subtitle || node.body || '').trim();
  const headLine = tagText && !titleText.includes(tagText)
    ? `<span class="cn-diag-tag">【${escapeHTML(tagText)}】</span>${escapeHTML(titleText)}`
    : escapeHTML(titleText || tagText);
  return `<button type="button" class="cn-diag-card is-${escapeHTML(variant)}${extraClass ? ` ${extraClass}` : ''}${isAct ? ' is-active' : ''}" data-testid="cn-diag-card" data-para-index="${pIdx}" data-tree-layer="${Math.max(0, pIdx - 1)}">
    <div class="cn-diag-card-title">${headLine}</div>
    ${subText ? `<div class="cn-diag-card-sub">${escapeHTML(subText)}</div>` : ''}
  </button>`;
}

/**
 * V2.1《六国论》卡片式网格 + 清晰折线箭头 + 右侧「论证母模拆解」竖排摘要卡渲染器
 * 完整支持 5 种论证结构拓扑：
 * - total_parallel（总分并列：顶卡 → 双/三分叉并列卡 → 过渡 → 底卡）
 * - refute_establish（破立结合：立靶总论顶卡 → 破谬/立论双卡 → 过渡推演卡 → 卒章讽谏底卡）
 * - contrast（正反对比：顶卡 → 左正面立证 VS 右反面反证双栏对照卡 → 底部因果落差卡）
 * - story_to_reason（借事寓理：史事/寓言顶卡 → 蓝色「由事入理转折」卡 → 事理映射分枝 → 讽戒底卡）
 * - progressive（层进推因：阶梯剥笋串联卡片组 → 底部对策归结卡）
 */
export function renderClassicalDiagramHtml(rawDiagram, structureType = '', { activeParaIndex = -1 } = {}) {
  const diagram = normalizeClassicalDiagram(rawDiagram, structureType);
  if (!diagram) return '';
  const layout = diagram.layout || normalizeClassicalStructureType(structureType) || 'total_parallel';
  const meta = getClassicalStructureMeta(layout) || CLASSICAL_ARGUMENT_STRUCTURES[0];
  const branches = Array.isArray(diagram.branches) ? diagram.branches : [];
  let flowHtml = '';

  if (layout === 'progressive') {
    const steps = [
      diagram.topNode ? { node: diagram.topNode, variant: 'top', stepLabel: '第 1 阶' } : null,
      ...branches.map((b, i) => ({ node: b, variant: i % 2 === 0 ? 'branch' : 'warm', stepLabel: `第 ${i + 2} 阶` })),
      diagram.transitionNode ? { node: diagram.transitionNode, variant: 'transition', stepLabel: '深化推演' } : null,
      diagram.bottomNode ? { node: diagram.bottomNode, variant: 'bottom', stepLabel: '归结对策' } : null,
    ].filter(Boolean);
    flowHtml = `<div class="cn-diag-progressive" data-layout="progressive">
      ${steps
        .map((st, idx) => {
          const arrow = idx > 0 ? buildDiagramDownArrowSvg('推因深化') : '';
          const stepWrap = `<div class="cn-diag-step-row" style="--step-indent:${Math.min(idx, 3)}">
            <span class="cn-diag-step-no">${escapeHTML(st.stepLabel)}</span>
            ${renderDiagramNodeCard(st.node, { variant: st.variant, activeParaIndex })}
          </div>`;
          return `${arrow}${stepWrap}`;
        })
        .join('')}
    </div>`;
  } else if (layout === 'story_to_reason') {
    const parts = [];
    if (diagram.topNode) {
      parts.push(renderDiagramNodeCard(diagram.topNode, { variant: 'story', activeParaIndex }));
    }
    if (diagram.transitionNode) {
      parts.push(buildDiagramDownArrowSvg('由事入理'));
      parts.push(renderDiagramNodeCard(diagram.transitionNode, { variant: 'pivot', activeParaIndex }));
    }
    if (branches.length >= 2) {
      parts.push(buildDiagramForkArrowSvg(branches.length));
      parts.push(
        `<div class="cn-diag-branches cols-${Math.min(3, branches.length)}">${branches
          .map((b) => renderDiagramNodeCard(b, { variant: 'branch', activeParaIndex }))
          .join('')}</div>`
      );
      if (diagram.bottomNode) parts.push(buildDiagramConvergeArrowSvg(branches.length));
    } else if (branches.length === 1) {
      parts.push(buildDiagramDownArrowSvg());
      parts.push(renderDiagramNodeCard(branches[0], { variant: 'branch', activeParaIndex }));
      if (diagram.bottomNode) parts.push(buildDiagramDownArrowSvg());
    } else if (diagram.bottomNode && parts.length) {
      parts.push(buildDiagramDownArrowSvg('寓理讽戒'));
    }
    if (diagram.bottomNode) {
      parts.push(renderDiagramNodeCard(diagram.bottomNode, { variant: 'bottom', activeParaIndex }));
    }
    flowHtml = `<div class="cn-diag-stack" data-layout="story_to_reason">${parts.join('')}</div>`;
  } else if (layout === 'contrast') {
    const parts = [];
    if (diagram.topNode) {
      parts.push(renderDiagramNodeCard(diagram.topNode, { variant: 'top', activeParaIndex }));
    }
    if (branches.length >= 2) {
      parts.push(buildDiagramForkArrowSvg(2));
      parts.push(`<div class="cn-diag-contrast-pair">
        ${renderDiagramNodeCard(branches[0], { variant: 'positive', activeParaIndex, extraClass: 'is-contrast-pos' })}
        <div class="cn-diag-vs-badge" aria-hidden="true">VS</div>
        ${renderDiagramNodeCard(branches[1], { variant: 'negative', activeParaIndex, extraClass: 'is-contrast-neg' })}
      </div>`);
      if (diagram.transitionNode) {
        parts.push(buildDiagramConvergeArrowSvg(2));
        parts.push(renderDiagramNodeCard(diagram.transitionNode, { variant: 'transition', activeParaIndex }));
        if (diagram.bottomNode) parts.push(buildDiagramDownArrowSvg());
      } else if (diagram.bottomNode) {
        parts.push(buildDiagramConvergeArrowSvg(2));
      }
    } else if (branches.length === 1) {
      parts.push(buildDiagramDownArrowSvg());
      parts.push(renderDiagramNodeCard(branches[0], { variant: 'branch', activeParaIndex }));
      if (diagram.bottomNode) parts.push(buildDiagramDownArrowSvg());
    } else if (diagram.bottomNode && parts.length) {
      parts.push(buildDiagramDownArrowSvg());
    }
    if (diagram.bottomNode) {
      parts.push(renderDiagramNodeCard(diagram.bottomNode, { variant: 'bottom', activeParaIndex }));
    }
    flowHtml = `<div class="cn-diag-stack" data-layout="contrast">${parts.join('')}</div>`;
  } else {
    // total_parallel（总分并列）与 refute_establish（破立结合）
    const parts = [];
    if (diagram.topNode) {
      parts.push(renderDiagramNodeCard(diagram.topNode, { variant: 'top', activeParaIndex }));
    }
    if (branches.length >= 2) {
      parts.push(buildDiagramForkArrowSvg(branches.length));
      const isRefute = layout === 'refute_establish';
      parts.push(
        `<div class="cn-diag-branches cols-${Math.min(3, branches.length)}">${branches
          .map((b, i) =>
            renderDiagramNodeCard(b, {
              variant: isRefute && i === 0 ? 'refute' : 'branch',
              activeParaIndex,
            })
          )
          .join('')}</div>`
      );
      if (diagram.transitionNode) {
        parts.push(buildDiagramConvergeArrowSvg(branches.length));
        parts.push(renderDiagramNodeCard(diagram.transitionNode, { variant: 'transition', activeParaIndex }));
        if (diagram.bottomNode) parts.push(buildDiagramDownArrowSvg());
      } else if (diagram.bottomNode) {
        parts.push(buildDiagramConvergeArrowSvg(branches.length));
      }
    } else if (branches.length === 1) {
      parts.push(buildDiagramDownArrowSvg());
      parts.push(renderDiagramNodeCard(branches[0], { variant: 'branch', activeParaIndex }));
      if (diagram.transitionNode) {
        parts.push(buildDiagramDownArrowSvg());
        parts.push(renderDiagramNodeCard(diagram.transitionNode, { variant: 'transition', activeParaIndex }));
      }
      if (diagram.bottomNode) parts.push(buildDiagramDownArrowSvg());
    } else {
      if (diagram.transitionNode) {
        parts.push(buildDiagramDownArrowSvg());
        parts.push(renderDiagramNodeCard(diagram.transitionNode, { variant: 'transition', activeParaIndex }));
      }
      if (diagram.bottomNode && parts.length) parts.push(buildDiagramDownArrowSvg());
    }
    if (diagram.bottomNode) {
      parts.push(renderDiagramNodeCard(diagram.bottomNode, { variant: 'bottom', activeParaIndex }));
    }
    flowHtml = `<div class="cn-diag-stack" data-layout="${escapeHTML(layout)}">${parts.join('')}</div>`;
  }

  const sideItems = (diagram.sideOutline || [])
    .map(
      (it) => `<div class="cn-diag-side-item" data-testid="cn-diag-side-item">
        ${it.tag ? `<strong class="cn-diag-side-mark">【${escapeHTML(it.tag)}】</strong>` : ''}
        <span class="cn-diag-side-text">${escapeHTML(it.text)}</span>
      </div>`
    )
    .join('');

  const sideHtml = sideItems
    ? `<aside class="cn-diag-side-rail" data-testid="cn-diag-side-rail">
        <div class="cn-diag-side-title">论证母模拆解：</div>
        <div class="cn-diag-side-name">${escapeHTML(meta.diagramName || meta.name)}</div>
        <div class="cn-diag-side-list">${sideItems}</div>
      </aside>`
    : '';

  return `<div class="cn-diag-board" data-testid="cn-argument-diagram" data-layout="${escapeHTML(layout)}">
    <div class="cn-diag-main">${flowHtml}</div>
    ${sideHtml}
  </div>`;
}

function buildKgVerticalConnSvg(prevCount, nextCount, labels = [], style = 'solid', { compactV3 = false } = {}) {
  const dashAttr = style === 'dashed' ? ' stroke-dasharray="5 4"' : '';
  const uniqLabels = [...new Set((labels || []).map((s) => String(s || '').trim()).filter(Boolean))];
  const pillsHtml = uniqLabels.length
    ? `<div class="cn-kg-v-pills">${uniqLabels
        .map((lb) => {
          const isAmberPill = compactV3 ? AMBER_EDGE_RELATIONS.has(lb) : style === 'dashed';
          return `<span class="cn-kg-rel-pill${isAmberPill ? ' is-dashed' : ''}" data-testid="cn-graph-rel-pill">${escapeHTML(lb)}</span>`;
        })
        .join('')}</div>`
    : '';

  let svgHtml = '';
  if (prevCount === 1 && nextCount >= 2) {
    const n = Math.min(3, nextCount);
    const body =
      n === 3
        ? `<path d="M180 0 V15 M60 15 H300 M60 15 V30 M180 15 V30 M300 15 V30" fill="none" stroke="#6F8C7E" stroke-width="1.8"${dashAttr}/>
           <path d="M55 25 L60 32 L65 25 M175 25 L180 32 L185 25 M295 25 L300 32 L305 25" fill="none" stroke="#6F8C7E" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
        : `<path d="M180 0 V15 M90 15 H270 M90 15 V30 M270 15 V30" fill="none" stroke="#6F8C7E" stroke-width="1.8"${dashAttr}/>
           <path d="M85 25 L90 32 L95 25 M265 25 L270 32 L275 25" fill="none" stroke="#6F8C7E" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
    svgHtml = `<svg class="cn-kg-v-svg is-fork" viewBox="0 0 360 36" width="100%" height="36" preserveAspectRatio="none">${body}</svg>`;
  } else if (prevCount >= 2 && nextCount === 1) {
    const n = Math.min(3, prevCount);
    const body =
      n === 3
        ? `<path d="M60 0 V15 M180 0 V15 M300 0 V15 M60 15 H300 M180 15 V30" fill="none" stroke="#6F8C7E" stroke-width="1.8"${dashAttr}/>
           <path d="M175 25 L180 32 L185 25" fill="none" stroke="#6F8C7E" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
        : `<path d="M90 0 V15 M270 0 V15 M90 15 H270 M180 15 V30" fill="none" stroke="#6F8C7E" stroke-width="1.8"${dashAttr}/>
           <path d="M175 25 L180 32 L185 25" fill="none" stroke="#6F8C7E" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
    svgHtml = `<svg class="cn-kg-v-svg is-converge" viewBox="0 0 360 36" width="100%" height="36" preserveAspectRatio="none">${body}</svg>`;
  } else if (prevCount >= 2 && nextCount >= 2) {
    svgHtml = `<svg class="cn-kg-v-svg is-dual" viewBox="0 0 360 34" width="100%" height="34" preserveAspectRatio="none">
      <path d="M90 0 V28 M270 0 V28" fill="none" stroke="#6F8C7E" stroke-width="1.8"${dashAttr}/>
      <path d="M85 23 L90 30 L95 23 M265 23 L270 30 L275 23" fill="none" stroke="#6F8C7E" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  } else {
    svgHtml = `<svg class="cn-kg-v-svg is-straight" viewBox="0 0 120 34" width="120" height="34" preserveAspectRatio="xMidYMid meet">
      <line x1="60" y1="0" x2="60" y2="27" stroke="#6F8C7E" stroke-width="1.8"${dashAttr}/>
      <path d="M55 22 L60 30 L65 22" fill="none" stroke="#6F8C7E" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  return `<div class="cn-kg-v-conn" data-testid="cn-graph-v-conn" aria-hidden="true">${svgHtml}${pillsHtml}</div>`;
}

/**
 * V2.2 全篇结构网图渲染器（单一联动逻辑知识网图）：
 * - 完整支持全部 5 种论证结构拓扑（total_parallel / refute_establish / contrast / story_to_reason / progressive）；
 * - 卡片节点展示【第X段 · 结构作用】+ 精炼标题 + 简略段意概括；
 * - 同一行并列/对比节点横向并排展示，若存在同行关系边则在卡片间绘制虚线/实线横连 + 逻辑胶囊标签（如「并列」「对比」「破立对照」）；
 * - 跨行分叉/汇聚/直线连线绘制折线箭头 + 居中关系胶囊（如「总分」「因果推演」「由事入理」「递进」「借古讽今」）。
 */
export function renderClassicalKnowledgeGraphHtml(
  rawGraph,
  structureType = '',
  { activeParaIndex = -1, compactV3 = false, starredIds = null } = {}
) {
  const rawNodeById = new Map();
  if (Array.isArray(rawGraph?.nodes)) {
    for (const rn of rawGraph.nodes) {
      if (rn && rn.id) rawNodeById.set(String(rn.id), rn);
    }
  }

  const graph = normalizeClassicalGraphV22(rawGraph, structureType);
  if (!graph || !graph.nodes.length) return '';

  const stripParaPrefixLocal = (raw = '') => {
    const s = String(raw || '').trim();
    if (!s) return '';
    const bracketed = s.match(/^【\s*第\s*[0-9一二三四五六七八九十百]+\s*段\s*(?:[·・:：\-—–\s]+([^】]+))?\s*】$/);
    if (bracketed) return String(bracketed[1] || '').trim();
    return s.replace(/^(?:【\s*)?第\s*[0-9一二三四五六七八九十百]+\s*段\s*(?:[·・:：\-—–\s]+|】\s*)*/, '').trim();
  };

  const layout = graph.layout || normalizeClassicalStructureType(structureType) || 'total_parallel';
  const rowsMap = new Map();
  for (const nd of graph.nodes) {
    const r = Number.isFinite(Number(nd.row)) ? Number(nd.row) : 0;
    if (!rowsMap.has(r)) rowsMap.set(r, []);
    rowsMap.get(r).push(nd);
  }
  const sortedRows = [...rowsMap.keys()].sort((a, b) => a - b);
  for (const r of sortedRows) {
    rowsMap.get(r).sort((a, b) => (Number(a.col) || 0) - (Number(b.col) || 0));
  }

  const findEdgeBetween = (idA, idB) =>
    graph.edges.find((e) => (e.from === idA && e.to === idB) || (e.from === idB && e.to === idA)) || null;

  const renderNodeBtn = (nd) => {
    const pIdx = Number(nd.paraIndex) || 1;
    const isAct = activeParaIndex > 0 && activeParaIndex === pIdx;
    const tone = ['green', 'amber', 'neutral'].includes(nd.tone) ? nd.tone : 'neutral';
    if (compactV3) {
      const rawNd = rawNodeById.get(String(nd.id)) || nd;
      const cleanTitle = stripParaPrefixLocal(rawNd.title || nd.title || '');
      const cleanStage = stripParaPrefixLocal(rawNd.stage ?? rawNd.role ?? nd.role ?? '');
      const badgeToneCls = rawNd.stageTone === 'amber' || (!rawNd.stageTone && tone === 'amber') ? 'is-amber' : 'is-sage';
      const stageHtml = cleanStage
        ? `<span class="v3-stage-tag ${badgeToneCls} v3-chain-stage-tag" data-testid="v3-graph-stage">${escapeHTML(cleanStage)}</span>`
        : '';
      const crossRef = rawNd.crossRef && rawNd.crossRef.label ? rawNd.crossRef : null;
      const crossRefHtml = crossRef
        ? `<span role="button" tabindex="0" class="v3-crossref-badge v3-chain-crossref-badge" data-testid="v3-crossref-badge" data-target-mat="${escapeHTML(crossRef.targetMaterialId || '')}" data-target-block="${escapeHTML(crossRef.targetBlockId || '')}">↳ ${escapeHTML(crossRef.label)}</span>`
        : '';
      const blkId = String(rawNd.blockId || nd.id || '');
      const isStarred = Boolean(starredIds && starredIds.has(blkId));
      const starHtml = `<span role="button" tabindex="0" class="v3-star-btn${isStarred ? ' is-starred' : ''} v3-chain-star-btn" data-testid="v3-graph-star" data-block-id="${escapeHTML(blkId)}" title="${isStarred ? '已标不熟，点击编辑' : '标记此节点不熟'}">${isStarred ? '★' : '☆'}</span>`;
      return `<div role="button" tabindex="0" class="cn-kg-node v3-graph-node is-${escapeHTML(tone)}${isAct ? ' is-active' : ''}" data-testid="cn-graph-node" data-node-id="${escapeHTML(nd.id)}" data-para-index="${pIdx}" data-tree-layer="${Math.max(0, pIdx - 1)}">
        <div class="v3-chain-row-1">
          <strong class="v3-chain-title">${escapeHTML(cleanTitle)}</strong>
          <div class="v3-chain-row-1-right">${stageHtml}${crossRefHtml}${starHtml}</div>
        </div>
        ${nd.summary ? `<div class="v3-chain-row-2"><span class="v3-chain-summary">${escapeHTML(nd.summary)}</span></div>` : ''}
      </div>`;
    }
    const metaLabel = nd.role ? `第${pIdx}段 · ${nd.role}` : `第${pIdx}段`;
    return `<button type="button" class="cn-kg-node is-${escapeHTML(tone)}${isAct ? ' is-active' : ''}" data-testid="cn-graph-node" data-node-id="${escapeHTML(nd.id)}" data-para-index="${pIdx}" data-tree-layer="${Math.max(0, pIdx - 1)}">
      <div class="cn-kg-node-meta">【${escapeHTML(metaLabel)}】</div>
      <div class="cn-kg-node-title">${escapeHTML(nd.title)}</div>
      ${nd.summary ? `<div class="cn-kg-node-summary">${escapeHTML(nd.summary)}</div>` : ''}
    </button>`;
  };

  const parts = [];
  for (let rIdx = 0; rIdx < sortedRows.length; rIdx += 1) {
    const rowNodes = rowsMap.get(sortedRows[rIdx]);
    if (rIdx > 0) {
      const prevRow = rowsMap.get(sortedRows[rIdx - 1]);
      const prevIds = new Set(prevRow.map((n) => n.id));
      const curIds = new Set(rowNodes.map((n) => n.id));
      const crossEdges = graph.edges.filter((e) => prevIds.has(e.from) && curIds.has(e.to));
      const relLabels = crossEdges
        .map((e) => (compactV3 ? normalizeEdgeRelation(e.relation) : e.relation))
        .filter((lb) => Boolean(lb) && (!compactV3 || lb !== '顺承'));
      const connStyle = crossEdges.length && crossEdges.every((e) => e.style === 'dashed') ? 'dashed' : 'solid';
      parts.push(buildKgVerticalConnSvg(prevRow.length, rowNodes.length, relLabels, connStyle, { compactV3 }));
    }

    if (rowNodes.length === 1) {
      parts.push(`<div class="cn-kg-row is-single" data-row="${rIdx}">${renderNodeBtn(rowNodes[0])}</div>`);
    } else {
      const rowCells = [];
      for (let c = 0; c < rowNodes.length; c += 1) {
        if (c > 0) {
          const siblingEdge = findEdgeBetween(rowNodes[c - 1].id, rowNodes[c].id);
          if (siblingEdge) {
            const relLabel = compactV3 ? normalizeEdgeRelation(siblingEdge.relation) : siblingEdge.relation;
            const showRel = Boolean(relLabel) && (!compactV3 || relLabel !== '顺承');
            const st = siblingEdge.style === 'solid' ? 'solid' : 'dashed';
            const pillIsAmber = compactV3 ? AMBER_EDGE_RELATIONS.has(relLabel) : st === 'dashed';
            rowCells.push(`<div class="cn-kg-h-edge is-${st}" data-testid="cn-graph-h-edge" data-relation="${escapeHTML(relLabel)}" aria-hidden="true">
              <span class="cn-kg-h-line"></span>
              ${showRel ? `<span class="cn-kg-rel-pill${pillIsAmber ? ' is-dashed' : ' is-solid'}" data-testid="cn-graph-rel-pill">${escapeHTML(relLabel)}</span>` : ''}
              <span class="cn-kg-h-line"></span>
            </div>`);
          }
        }
        rowCells.push(renderNodeBtn(rowNodes[c]));
      }
      const hasSiblingEdge = rowNodes.some((n, c) => c > 0 && findEdgeBetween(rowNodes[c - 1].id, n.id));
      parts.push(
        `<div class="cn-kg-row is-multi cols-${Math.min(3, rowNodes.length)}${hasSiblingEdge ? ' has-h-edge' : ''}" data-row="${rIdx}">${rowCells.join('')}</div>`
      );
    }
  }

  return `<div class="cn-kg-board" data-testid="cn-knowledge-graph" data-layout="${escapeHTML(layout)}">${parts.join('')}</div>`;
}

/**
 * 构建 V2.1 文言文「全篇论证结构图」（严格宁缺毋滥）：
 * - 优先读取 V2.1 `passage.diagram`（输出 5 种拓扑卡片结构图 + 右侧拆解竖栏）；
 * - 向后兼容 V2.0 `passage.argumentGraph`（动态拓扑 SVG 有向图）；
 * - 其次兼容旧 `passage.argumentFlow` 与用户手填 `analysesMap`；
 * - 无精读结构数据时诚实返回空态，绝不按段序硬编假树。
 */
export function buildClassicalArgumentFlow(passage = {}, layers = [], analysesMap = {}) {
  const model = inferClassicalStructureModel(passage);
  const list = Array.isArray(layers) ? layers : [];
  const structKey = model?.key || passage?.structureType || '';
  const diagram = normalizeClassicalDiagram(passage?.diagram, structKey);
  const knowledgeGraph = normalizeClassicalGraphV22(passage?.graph || passage?.diagram, structKey);
  const realGraph = normalizeArgumentGraph(passage?.argumentGraph);

  const nodes = list
    .map((ly, idx) => {
      const saved = analysesMap?.[`${passage.id}#l${idx}`] || null;
      const aiLayer = Array.isArray(passage?.layers) ? passage.layers[idx] : null;
      const an = deriveLayerStructureAnalysis(
        ly?.text || '',
        idx,
        list.length,
        aiLayer
          ? {
              core: aiLayer.corePoint || aiLayer.core || '',
              method: aiLayer.hinge || aiLayer.sentenceLogic || '',
              role: aiLayer.method || aiLayer.hooks || '',
            }
          : null,
        saved
      );
      if (!an.hasData) return null;
      return {
        layerIndex: idx,
        stageBadge: aiLayer?.heading || aiLayer?.title || `第 ${idx + 1} 层`,
        thesis: an.core,
        evidence: an.role,
        hinge: an.method,
      };
    })
    .filter(Boolean);

  if (knowledgeGraph) {
    return {
      hasStructure: true,
      hasKnowledgeGraph: true,
      hasDiagram: Boolean(diagram),
      hasGraph: Boolean(realGraph),
      graph: knowledgeGraph,
      knowledgeGraphHtml: renderClassicalKnowledgeGraphHtml(knowledgeGraph, structKey || knowledgeGraph.layout),
      diagram,
      diagramHtml: diagram ? renderClassicalDiagramHtml(diagram, structKey || diagram.layout) : '',
      argumentGraph: realGraph,
      graphSvg: realGraph ? buildDirectedArgumentGraphSvg(realGraph) : '',
      flowChain: Array.isArray(passage?.flowChain) ? passage.flowChain.filter(Boolean) : [],
      model: model || getClassicalStructureMeta(knowledgeGraph.layout),
      nodes,
      tree: null,
      archetypeSteps: [],
    };
  }

  if (diagram) {
    return {
      hasStructure: true,
      hasKnowledgeGraph: false,
      hasDiagram: true,
      hasGraph: Boolean(realGraph),
      graph: null,
      knowledgeGraphHtml: '',
      diagram,
      diagramHtml: renderClassicalDiagramHtml(diagram, model?.key || diagram.layout),
      argumentGraph: realGraph,
      graphSvg: realGraph ? buildDirectedArgumentGraphSvg(realGraph) : '',
      flowChain: Array.isArray(passage?.flowChain) ? passage.flowChain.filter(Boolean) : [],
      model: model || getClassicalStructureMeta(diagram.layout),
      nodes,
      tree: null,
      archetypeSteps: [],
    };
  }

  if (realGraph) {
    return {
      hasStructure: true,
      hasDiagram: false,
      hasGraph: true,
      diagram: null,
      diagramHtml: '',
      argumentGraph: realGraph,
      graphSvg: buildDirectedArgumentGraphSvg(realGraph),
      flowChain: Array.isArray(passage?.flowChain) ? passage.flowChain.filter(Boolean) : [],
      model,
      nodes,
      tree: null,
      archetypeSteps: [],
    };
  }

  // 兼容旧版落盘的 passage.argumentFlow
  const savedFlow = passage?.argumentFlow && typeof passage.argumentFlow === 'object' ? passage.argumentFlow : null;
  if (savedFlow && savedFlow.tree && savedFlow.tree.root) {
    return {
      hasStructure: true,
      hasGraph: false,
      argumentGraph: null,
      graphSvg: '',
      flowChain: Array.isArray(passage?.flowChain) ? passage.flowChain.filter(Boolean) : [],
      model,
      nodes,
      tree: savedFlow.tree,
      archetypeSteps: Array.isArray(savedFlow.archetypeSteps) ? savedFlow.archetypeSteps : [],
    };
  }

  // 若用户已手动填写逐层结构分析，按真实手填层数呈现线性真实节点（绝不伪造分支或母模套话）
  if (nodes.length > 0) {
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const middleNodes = nodes.length > 2 ? nodes.slice(1, -1) : nodes.slice(1);
    const tree = {
      root: {
        badge: '核心主旨',
        title: String(passage?.thesis || passage?.summary || '').trim() || trimShort(first.thesis, 38),
        detail: trimShort(first.evidence || first.hinge || '', 44),
        layerIndex: first.layerIndex,
      },
      branches: middleNodes.map((nd, bIdx) => ({
        id: `branch-${bIdx + 1}`,
        badge: `第${nd.layerIndex + 1}层`,
        title: trimShort(nd.thesis || `第${nd.layerIndex + 1}层`, 34),
        bullets: [nd.evidence, nd.hinge].filter(Boolean).map((x) => trimShort(x, 34)),
        layerIndex: nd.layerIndex,
      })),
      transition: null,
      conclusion:
        nodes.length > 1
          ? {
              badge: `收束 · 第${last.layerIndex + 1}层`,
              title: trimShort(last.thesis || last.evidence || '', 40),
              detail: trimShort(last.evidence || last.hinge || '', 44),
              layerIndex: last.layerIndex,
            }
          : null,
    };
    return {
      hasStructure: true,
      hasGraph: false,
      argumentGraph: null,
      graphSvg: '',
      flowChain: Array.isArray(passage?.flowChain) ? passage.flowChain.filter(Boolean) : [],
      model,
      nodes,
      tree,
      archetypeSteps: [],
    };
  }

  // 无 AI / 免 API / 手填精读数据 → 宁缺毋滥，诚实返回空态
  return {
    hasStructure: false,
    hasGraph: false,
    argumentGraph: null,
    graphSvg: '',
    flowChain: [],
    model,
    nodes: [],
    tree: null,
    archetypeSteps: [],
  };
}

/** 内置 2 篇经典同结构对照示范篇目（仅当本地 passages 为空时按需提供示范，绝不覆盖或清空用户数据） */
export const DEMO_COMPARISON_PASSAGES = Object.freeze([
  Object.freeze({
    id: 'demo-liuguo-v16',
    title: '《六国论》',
    source: '苏洵 · 嘉祐集',
    structureType: 'refute_establish',
    genre: 'argument',
    structureModel: 'refute_establish',
    thesis: '六国破灭，非兵不利，战不善，弊在赂秦。',
    thesisQuote: '六国破灭，非兵不利，战不善，弊在赂秦。',
    thesisSummary: '六国覆灭之根因在于赂秦（赂秦力亏、不赂者失援）',
    thesisObj: {
      quote: '六国破灭，非兵不利，战不善，弊在赂秦。',
      summary: '六国覆灭之根因在于赂秦（赂秦力亏、不赂者失援）',
    },
    flowSummary: '起笔破谬（第1段） → 史例反证（第2段） → 论证弊害（第3段） → 假设推演（第4段） → 借古讽今（第5段）',
    thread: '起笔破谬（第1段） → 史例反证（第2段） → 论证弊害（第3段） → 假设推演（第4段） → 借古讽今（第5段）',
    boneProfile: {
      opening: '开门否定「兵不利、战不善」世俗误见，立靶直破「弊在赂秦」',
      thesis: '六国破灭，弊在赂秦（赂秦力亏 + 不赂者以赂者丧）',
      middlePattern: '双线分证：先以韩魏楚「抱薪救火」证赂秦力亏，再以齐燕赵失援证全局联动',
      ending: '「呜呼」转入假设推演，借六国覆辙讽谏北宋统治者勿重蹈妥协旧路',
    },
    layers: [
      {
        paraIndex: 1,
        heading: '第1段 · 提笔破谬（立论）',
        roleLabel1: '分论点',
        corePoint: '破题直指核心：弊在赂秦',
        roleLabel2: '论证',
        method: '双线立法：①赂秦力亏；②不赂者失援独亡',
        roleLabel3: '逻辑枢纽',
        hinge: '设问推进：“或曰…” → 归结“故曰”',
        highlights: [
          { id: 'lg-p1-h1', quote: '六国破灭，非兵不利，战不善，弊在赂秦。', role: 'thesis', tag: '总论点中心句', targetField: 'corePoint', isSkeleton: true },
          { id: 'lg-p1-h2', quote: '赂秦而力亏，破灭之道也。', role: 'subThesis', tag: '分论点一', targetField: 'method', isSkeleton: true },
          { id: 'lg-p1-h3', quote: '不赂者以赂者丧，盖失强援，不能独完。', role: 'subThesis', tag: '分论点二', targetField: 'method', isSkeleton: true },
          { id: 'lg-p1-h4', quote: '故曰', role: 'hinge', tag: '逻辑枢纽', targetField: 'hinge', isSkeleton: false },
        ],
      },
      {
        paraIndex: 2,
        heading: '第2段 · 割地赂秦之害（正反对比）',
        roleLabel1: '分论点',
        corePoint: '割地事秦如抱薪救火，必致颠覆',
        roleLabel2: '论证',
        method: '正反百倍对比，祖先创业与子孙割地类比',
        roleLabel3: '逻辑枢纽',
        hinge: '递进因果：“然则…” → “故…” → “至于…”',
        highlights: [
          { id: 'lg-p2-h1', quote: '较秦之所得，与战胜而得者，其实百倍；诸侯之所亡，与战败而亡者，其实亦百倍。', role: 'evidence', tag: '正反对比论证', targetField: 'method', isSkeleton: false },
          { id: 'lg-p2-h2', quote: '然则', role: 'hinge', tag: '逻辑枢纽', targetField: 'hinge', isSkeleton: false },
          { id: 'lg-p2-h3', quote: '“以地事秦，犹抱薪救火，薪不尽，火不灭。”', role: 'subThesis', tag: '中心句喻证', targetField: 'corePoint', isSkeleton: true },
        ],
      },
      {
        paraIndex: 3,
        heading: '第3段 · 不赂者失援而亡（逐国析因）',
        roleLabel1: '分论点',
        corePoint: '齐燕赵未赂秦，却因失强援与策略失误相继覆灭',
        roleLabel2: '论证',
        method: '逐国史例：齐附秦失援、燕用荆卿速祸、赵诛李牧不终',
        roleLabel3: '逻辑枢纽',
        hinge: '设问切入“何哉？” → 因果“是故…” → 惋惜“惜其…”',
        highlights: [
          { id: 'lg-p3-h1', quote: '齐人未尝赂秦，终继五国迁灭，何哉？与嬴而不助五国也。', role: 'subThesis', tag: '分论点', targetField: 'corePoint', isSkeleton: true },
          { id: 'lg-p3-h2', quote: '燕赵之君，始有远略，能守其土，义不赂秦。', role: 'evidence', tag: '史例论据', targetField: 'method', isSkeleton: false },
          { id: 'lg-p3-h3', quote: '是故', role: 'hinge', tag: '逻辑枢纽', targetField: 'hinge', isSkeleton: false },
        ],
      },
      {
        paraIndex: 4,
        heading: '第4段 · 反面假设与借古讽今',
        roleLabel1: '分论点',
        corePoint: '合力抗秦本可胜，警示统治者勿为积威所劫',
        roleLabel2: '论证',
        method: '反面假设推演（并力西向）→ 借六国破亡讽谏当世',
        roleLabel3: '逻辑枢纽',
        hinge: '感叹转折“呜呼！” → “悲夫！” → 假设收束“苟以…”',
        highlights: [
          { id: 'lg-p4-h1', quote: '则吾恐秦人食之不得下咽也。', role: 'evidence', tag: '反面假设', targetField: 'method', isSkeleton: true },
          { id: 'lg-p4-h2', quote: '为国者无使为积威之所劫哉！', role: 'conclusion', tag: '卒章显志/讽今', targetField: 'corePoint', isSkeleton: true },
          { id: 'lg-p4-h3', quote: '苟以天下之大，下而从六国破亡之故事，是又在六国下矣。', role: 'conclusion', tag: '借古讽今', targetField: 'hinge', isSkeleton: true },
        ],
      },
    ],
    diagram: {
      layout: 'refute_establish',
      topNode: { tag: '总论点', title: '六国破灭，弊在赂秦', subtitle: '破除“兵不利、战不善”之谬论，确立核心论断（第1段）', paraIndex: 1 },
      branches: [
        { tag: '分论点一', title: '赂秦力亏（第2段）', body: '【割地之害】百倍对比、祖孙对比 → “抱薪救火”论证势必自毁', paraIndex: 2 },
        { tag: '分论点二', title: '不赂者以赂者丧（第3段）', body: '【失援之害】齐（与嬴）、燕（荆卿）、赵（杀良将）失援独亡', paraIndex: 3 },
      ],
      transitionNode: { tag: '假设推演', title: '反面论证（第4段）', subtitle: '“并力西向，则吾恐秦人食之不得下咽也” → 论证合力抗秦可行性', paraIndex: 4 },
      bottomNode: { tag: '借古讽今 · 卒章显志', title: '“为国者无使为积威之所劫哉！”', subtitle: '警戒北宋统治者勿以绥靖苟安，重蹈六国覆辙（第4段）', paraIndex: 4 },
      sideOutline: [
        { tag: '破', text: '驳旧见：驳“兵不利、战不善”' },
        { tag: '立', text: '立本论：确立“弊在赂秦”' },
        { tag: '证', text: '正反论证：赂秦力亏 vs 不赂者失援' },
        { tag: '推', text: '假设推演：合力抗秦可行性' },
        { tag: '讽', text: '借古讽今：讽刺北宋苟安岁币' },
      ],
    },
    paragraphs: [
      {
        paraIndex: 1,
        highlights: [
          { quote: '六国破灭，非兵不利，战不善，弊在赂秦。', category: 'thesis', badge: '总论点' },
          { quote: '赂秦而力亏，破灭之道也。', category: 'subThesis', badge: '分论点一' },
          { quote: '或曰', category: 'logicWord', badge: '逻辑词·设问' },
          { quote: '不赂者以赂者丧，盖失强援，不能独完。', category: 'subThesis', badge: '分论点二' },
          { quote: '故曰', category: 'logicWord', badge: '逻辑词·因果' },
        ],
      },
      {
        paraIndex: 2,
        highlights: [
          { quote: '较秦之所得，与战胜而得者，其实百倍；诸侯之所亡，与战败而亡者，其实亦百倍。', category: 'method', badge: '论证·对比' },
          { quote: '然则', category: 'logicWord', badge: '逻辑词·转折' },
          { quote: '故', category: 'logicWord', badge: '逻辑词·因果' },
          { quote: '“以地事秦，犹抱薪救火，薪不尽，火不灭。”', category: 'method', badge: '论证·比喻' },
        ],
      },
      {
        paraIndex: 3,
        highlights: [
          { quote: '齐人未尝赂秦，终继五国迁灭，何哉？与嬴而不助五国也。', category: 'subThesis', badge: '分论点二' },
          { quote: '燕赵之君，始有远略，能守其土，义不赂秦。', category: 'evidence', badge: '论据·史例' },
          { quote: '是故', category: 'logicWord', badge: '逻辑词·因果' },
          { quote: '洎牧以谗诛，邯郸为郡，惜其用武而不终也。', category: 'evidence', badge: '论据·史例' },
        ],
      },
      {
        paraIndex: 4,
        highlights: [
          { quote: '以赂秦之地封天下之谋臣，以事秦之心礼天下之奇才，并力西向，则吾恐秦人食之不得下咽也。', category: 'method', badge: '论证·假设' },
          { quote: '为国者无使为积威之所劫哉！', category: 'conclusion', badge: '归结警示' },
          { quote: '苟以天下之大，下而从六国破亡之故事，是又在六国下矣。', category: 'conclusion', badge: '借古讽今' },
        ],
      },
    ],
    graph: {
      layout: 'total_parallel',
      nodes: [
        { id: 'lg-n1', paraIndex: 1, role: '提出总论点', title: '六国破灭，弊在赂秦', summary: '驳斥“兵不利、战不善”旧见，提出赂秦力亏与失援独亡两条分论。', tone: 'green', row: 0, col: 0 },
        { id: 'lg-n2', paraIndex: 2, role: '分论点一', title: '赂秦而力亏', summary: '借秦得诸侯亡百倍对比与“抱薪救火”设喻，证割地自毁之道。', tone: 'amber', row: 1, col: 0 },
        { id: 'lg-n3', paraIndex: 3, role: '分论点二', title: '不赂者以赂者丧', summary: '以齐附秦失援、燕用荆卿、赵诛李牧三例，证失强援而独亡。', tone: 'amber', row: 1, col: 1 },
        { id: 'lg-n4', paraIndex: 4, role: '归结警示', title: '假设推演 · 借古讽今', summary: '假设六国并力西向足可制秦，警示北宋统治者切勿为积威所劫。', tone: 'green', row: 2, col: 0 },
      ],
      edges: [
        { from: 'lg-n1', to: 'lg-n2', relation: '总分', style: 'solid' },
        { from: 'lg-n1', to: 'lg-n3', relation: '总分', style: 'solid' },
        { from: 'lg-n2', to: 'lg-n3', relation: '并列', style: 'dashed' },
        { from: 'lg-n2', to: 'lg-n4', relation: '因果推演', style: 'solid' },
        { from: 'lg-n3', to: 'lg-n4', relation: '借古讽今', style: 'solid' },
      ],
    },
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
    structureType: 'contrast',
    genre: 'argument',
    structureModel: 'contrast',
    thesis: '仁义不施而攻守之势异也。',
    thesisQuote: '仁义不施而攻守之势异也。',
    thesisSummary: '强秦速亡并非地小兵弱，根本在于攻守易势后不施仁义',
    thesisObj: {
      quote: '仁义不施而攻守之势异也。',
      summary: '强秦速亡并非地小兵弱，根本在于攻守易势后不施仁义',
    },
    flowSummary: '极写秦兴之盛（第1段） → 对比陈涉之微（第2段） → 四重极值对比卒章显志（第3段）',
    thread: '极写秦兴之盛（第1段） → 对比陈涉之微（第2段） → 四重极值对比卒章显志（第3段）',
    boneProfile: {
      opening: '先铺陈秦吞六国之势，与陈涉揭竿而起形成悬殊反差，树立「为何强秦速亡」之靶',
      thesis: '强秦速亡并非兵弱城浅，根本在于「仁义不施而攻守之势异也」',
      middlePattern: '四重极值对比（陈涉与九国之师对比：武器、兵力、谋士、地盘全线劣势却推翻强秦）',
      ending: '篇末一句卒章显志，以强秦覆灭警醒汉文帝须施仁义、重守成',
    },
    layers: [
      {
        paraIndex: 1,
        heading: '第1段 · 极写强秦一统盛势',
        roleLabel1: '对比论点',
        corePoint: '极写秦始皇扫平六国、南取北却之无敌盛势，为后文骤亡张本',
        roleLabel2: '正反对照',
        method: '铺排“吞二周”“履至尊”“威振四海”建立盛极坐标',
        roleLabel3: '逻辑枢纽',
        hinge: '时间推进“及至始皇” → “乃使”层层推高盛势',
        highlights: [
          { id: 'gq-p1-h1', quote: '吞二周而亡诸侯，履至尊而制六合，执敲扑而鞭笞天下，威振四海。', role: 'evidence', tag: '盛势铺陈', targetField: 'method', isSkeleton: true },
        ],
      },
      {
        paraIndex: 2,
        heading: '第2段 · 陡转写陈涉起事之微',
        roleLabel1: '对比论点',
        corePoint: '以陈涉之卑微起事却令秦族倾覆，制造极致因果反差',
        roleLabel2: '正反对照',
        method: '寒微出身 + 疲弊数百之卒 vs 天下云集响应亡秦',
        roleLabel3: '逻辑枢纽',
        hinge: '强转折“然而”急刹车，用“遂”字直落亡秦结局',
        highlights: [
          { id: 'gq-p2-h1', quote: '然而', role: 'hinge', tag: '强转折枢纽', targetField: 'hinge', isSkeleton: false },
          { id: 'gq-p2-h2', quote: '山东豪俊遂并起而亡秦族矣。', role: 'subThesis', tag: '骤亡反差', targetField: 'corePoint', isSkeleton: true },
        ],
      },
      {
        paraIndex: 3,
        heading: '第3段 · 四重极值对比与卒章显志',
        roleLabel1: '对比论点',
        corePoint: '排除地利兵甲等外因，归结于“仁义不施而攻守之势异也”',
        roleLabel2: '正反对照',
        method: '四组“非……”把陈涉与九国之师全维度对比，再对秦兴百年与一夫作难',
        roleLabel3: '逻辑枢纽',
        hinge: '递进“且夫” → 双设问“何也？”逼出全篇唯一核心论点',
        highlights: [
          { id: 'gq-p3-h1', quote: '且夫', role: 'hinge', tag: '逻辑枢纽', targetField: 'hinge', isSkeleton: false },
          { id: 'gq-p3-h2', quote: '仁义不施而攻守之势异也。', role: 'thesis', tag: '总论点中心句', targetField: 'corePoint', isSkeleton: true },
        ],
      },
    ],
    diagram: {
      layout: 'contrast',
      topNode: { tag: '悬殊之问', title: '强秦盛极而速亡，何也？', subtitle: '以百余年强盛与一夫作难形成强烈反差', paraIndex: 1 },
      branches: [
        { tag: '强盛一极', title: '秦与九国之师（第1/3段）', body: '雍州崤函之固、钩戟长铩、万乘之势、深谋远虑', paraIndex: 1 },
        { tag: '卑微一极', title: '陈涉起义（第2/3段）', body: '瓮牖绳枢、锄耰棘矜、谪戍数百之众，竟亡秦族', paraIndex: 2 },
      ],
      bottomNode: { tag: '因果落差 · 卒章显志', title: '仁义不施而攻守之势异也', subtitle: '守成须施仁义，警醒汉文帝勿重蹈秦亡之覆辙（第3段）', paraIndex: 3 },
      sideOutline: [
        { tag: '盛', text: '极写秦统六合之势' },
        { tag: '微', text: '“然而”陡转写陈涉寒微' },
        { tag: '比', text: '四重“非……”极值对照' },
        { tag: '断', text: '归因“仁义不施而攻守势异”' },
      ],
    },
    paragraphs: [
      {
        paraIndex: 1,
        highlights: [
          { quote: '吞二周而亡诸侯，履至尊而制六合，执敲扑而鞭笞天下，威振四海。', category: 'evidence', badge: '论据·史例' },
          { quote: '乃使', category: 'logicWord', badge: '逻辑词·递进' },
        ],
      },
      {
        paraIndex: 2,
        highlights: [
          { quote: '然而', category: 'logicWord', badge: '逻辑词·转折' },
          { quote: '斩木为兵，揭竿为旗，天下云集响应，赢粮而景从。', category: 'evidence', badge: '论据·史例' },
          { quote: '山东豪俊遂并起而亡秦族矣。', category: 'subThesis', badge: '反差结果' },
        ],
      },
      {
        paraIndex: 3,
        highlights: [
          { quote: '且夫', category: 'logicWord', badge: '逻辑词·递进' },
          { quote: '陈涉之位，非尊于齐、楚、燕、赵、韩、魏、宋、卫、中山之君也；锄耰棘矜，非铦于钩戟长铩也', category: 'method', badge: '论证·对比' },
          { quote: '然而成败异变，功业相反，何也？', category: 'logicWord', badge: '逻辑词·设问' },
          { quote: '仁义不施而攻守之势异也。', category: 'thesis', badge: '总论点' },
        ],
      },
    ],
    graph: {
      layout: 'contrast',
      nodes: [
        { id: 'gq-n1', paraIndex: 1, role: '盛极铺陈', title: '强秦一统六合之盛', summary: '铺写秦始皇扫平诸侯、南取北却之势，立下盛极坐标。', tone: 'neutral', row: 0, col: 0 },
        { id: 'gq-n2', paraIndex: 2, role: '骤亡反差', title: '陈涉寒微揭竿亡秦', summary: '“然而”陡转，以数百疲卒揭竿响应推翻秦族制造悬殊反差。', tone: 'amber', row: 0, col: 1 },
        { id: 'gq-n3', paraIndex: 3, role: '归结警示', title: '仁义不施而攻守之势异也', summary: '以四重“非……”对比排除地利兵甲外因，逼出不施仁义之根因。', tone: 'green', row: 1, col: 0 },
      ],
      edges: [
        { from: 'gq-n1', to: 'gq-n2', relation: '对比', style: 'dashed' },
        { from: 'gq-n1', to: 'gq-n3', relation: '因果推演', style: 'solid' },
        { from: 'gq-n2', to: 'gq-n3', relation: '因果推演', style: 'solid' },
      ],
    },
    rawText: [
      '及至始皇，奋六世之余烈，振长策而御宇内，吞二周而亡诸侯，履至尊而制六合，执敲扑而鞭笞天下，威振四海。南取百越之地，以为桂林、象郡；百越之君，俯首系颈，委命下吏。乃使蒙恬北筑长城而守藩篱，却匈奴七百余里。',
      '然而陈涉瓮牖绳枢之子，氓隶之人，而迁徙之徒也；才能不及中人，非有仲尼、墨翟之贤，陶朱、猗顿之富；蹑足行伍之间，而倔起阡陌之中，率疲弊之卒，将数百之众，转而攻秦；斩木为兵，揭竿为旗，天下云集响应，赢粮而景从。山东豪俊遂并起而亡秦族矣。',
      '且夫天下非小弱也，雍州之地，崤函之固，自若也。陈涉之位，非尊于齐、楚、燕、赵、韩、魏、宋、卫、中山之君也；锄耰棘矜，非铦于钩戟长铩也；谪戍之众，非抗于九国之师也；深谋远虑，行军用兵之道，非及乡时之士也。然而成败异变，功业相反，何也？试使山东之国与陈涉度长絜大，比权量力，则不可同年而语矣。然秦以区区之地，致万乘之势，序八州而朝同列，百有余年矣；然后以六合为家，崤函为宫；一夫作难而七庙隳，身死人手，为天下笑者，何也？仁义不施而攻守之势异也。',
    ].join('\n\n'),
  }),
]);

/**
 * V2.1 统一文言文 AI / 免 API 精读提示词（向后兼容旧版调用方，保留导出；
 * 生产录入台已升级为「结构网图」与「核心实词」双通道彻底解耦：`buildClassicalStructurePrompt` / `buildClassicalPointsPrompt`）
 */
export function buildClassicalCapturePrompt(rawText = '', options = {}) {
  return buildClassicalPrompt(rawText, options);
}

/* ==================== V2.3 文言文双通道引擎（结构网图通道 + 核心实词通道彻底解耦） ==================== */

function extractCjkOnly(text) {
  return (String(text || '').match(/[\u4e00-\u9fff]/g) || []).join('');
}

function collectNgrams(str, n) {
  const set = new Set();
  if (!str || str.length < n) return set;
  for (let i = 0; i <= str.length - n; i += 1) {
    set.add(str.slice(i, i + n));
  }
  return set;
}

/**
 * 解析层校准 ①：高亮跨段归位
 * 若 AI 把属于第 2、3 段的原句 `quote` 错塞进了 `paraIndex: 1`（或标错段号），
 * 自动按 `quote` 在 `physicalParagraphs` 中真实出现的物理段落归位，保证 1..N 每段 100% 精准高亮。
 */
export function recalibrateParagraphHighlights(rawParagraphs, physicalParagraphs = [], legacyLayers = []) {
  const phys = segmentClassicalPhysicalParagraphs(physicalParagraphs);
  const normalizedBase = normalizeClassicalParagraphsV22(rawParagraphs, legacyLayers);
  if (!phys.length) return normalizedBase;

  const N = phys.length;
  const buckets = phys.map((text, idx) => ({
    paraIndex: idx + 1,
    text,
    highlights: [],
    _seen: new Set(),
  }));

  const rawList = Array.isArray(rawParagraphs) && rawParagraphs.length
    ? rawParagraphs
    : (Array.isArray(legacyLayers) ? legacyLayers : []);

  const physCjk = phys.map((t) => extractCjkOnly(t));

  const locateBestParaForQuote = (quote, claimedPara) => {
    // 1. 先检查 AI 声明的段落是否真的包含该句（保留如「故」「则」这类多段共用逻辑词的声明段位）
    if (claimedPara >= 1 && claimedPara <= N) {
      if (locateTolerantQuoteSpan(phys[claimedPara - 1], quote)) {
        return claimedPara;
      }
    }

    // 2. 全文 1..N 扫描定位该原句真实所在的物理段
    const hits = [];
    for (let i = 0; i < N; i += 1) {
      const span = locateTolerantQuoteSpan(phys[i], quote);
      if (span) {
        hits.push({ para: i + 1, tier: span.tier });
      }
    }
    if (hits.length) {
      hits.sort((a, b) => {
        if (a.tier !== b.tier) return a.tier - b.tier;
        const da = claimedPara >= 1 && claimedPara <= N ? Math.abs(a.para - claimedPara) : a.para;
        const db = claimedPara >= 1 && claimedPara <= N ? Math.abs(b.para - claimedPara) : b.para;
        return da - db || a.para - b.para;
      });
      return hits[0].para;
    }

    // 3. 长句微差兜底：按 6 字滑动窗口在物理段 CJK 流中寻址
    const qCjk = extractCjkOnly(quote);
    if (qCjk.length >= 6) {
      let bestP = -1;
      let bestHits = 0;
      const win = Math.min(6, qCjk.length);
      for (let i = 0; i < N; i += 1) {
        let count = 0;
        for (let pos = 0; pos <= qCjk.length - win; pos += 2) {
          if (physCjk[i].includes(qCjk.slice(pos, pos + win))) count += 1;
        }
        if (count > bestHits) {
          bestHits = count;
          bestP = i + 1;
        }
      }
      if (bestP > 0 && bestHits >= 1) return bestP;
    }

    // 4. 实在无法匹配时回落到合法段号区间
    if (claimedPara >= 1 && claimedPara <= N) return claimedPara;
    return 1;
  };

  const defaultBadgeMap = {
    thesis: '总论点',
    subThesis: '分论点',
    evidence: '论据·史例',
    method: '论证·分析',
    logicWord: '逻辑词',
    conclusion: '归结警示',
  };

  rawList.forEach((p, idx) => {
    if (!p || typeof p !== 'object') return;
    const rawPIdx = Number(p.paraIndex);
    const claimedPara = Number.isFinite(rawPIdx) && rawPIdx >= 1 ? Math.round(rawPIdx) : idx + 1;
    const rawHls = Array.isArray(p.highlights) && p.highlights.length
      ? p.highlights
      : (Array.isArray(p.sentences) ? p.sentences : []);

    for (const hl of rawHls) {
      if (!hl || typeof hl !== 'object') continue;
      let quote = String(hl.quote || hl.text || '').trim();
      if (!quote) continue;
      let category = normalizeClassicalHighlightCategory(hl.category || hl.role);
      let badge = String(hl.badge || hl.tag || hl.linkCapsule || hl.label || defaultBadgeMap[category] || '').trim();

      // —— V2.3.1 解析层硬纠偏 ①：徽章归并到标准白名单（宁缺毋滥，杜绝自造标签）——
      const normBadge = normalizeClassicalBadge(badge);
      if (normBadge) badge = normBadge;

      // —— V2.3.1 解析层硬纠偏 ②：逻辑词超长自动裁剪（根治「整句变蓝」）——
      if (category === 'logicWord') {
        const cjkLen = (extractCjkOnly(quote) || quote).length;
        const extracted = extractClassicalLogicWord(quote);
        if (extracted && extracted.word !== quote) {
          // 句中含有真正的 1~4 字标志词 → 裁剪 quote 为标志词本身，badge 归并到对应标准逻辑词标签
          quote = extracted.word;
          badge = extracted.label;
        } else if (!extracted || cjkLen > 4) {
          // 句中没有标志词，或标志词本身已超 4 字（异常长词）→ 降级处理，绝不保留整句脏数据
          if (extracted && cjkLen > 4) {
            quote = extracted.word;
            badge = extracted.label;
          } else {
            // 不含任何标志词 → 丢弃该逻辑词高亮（宁缺毋滥），避免整句被标蓝
            continue;
          }
        }
      }

      const targetPara = locateBestParaForQuote(quote, claimedPara);
      const bucket = buckets[targetPara - 1];
      const dedupKey = `${extractCjkOnly(quote) || quote}::${category}`;
      if (bucket._seen.has(dedupKey)) continue;
      bucket._seen.add(dedupKey);
      bucket.highlights.push({
        id: `p${targetPara}-h${bucket.highlights.length + 1}`,
        quote,
        category,
        badge,
      });
    }
  });

  return buckets.map(({ paraIndex, text, highlights }) => ({ paraIndex, text, highlights }));
}

/**
 * 解析层校准 ②：全篇结构网图节点段号校准
 * 若节点内容/引用句明确落在物理第 k 段而 AI 将 `paraIndex` 标错（例如全文 3 段节点全标 1，或第 3 段错标为 2），
 * 自动校准回真实物理段号 k，并同步清理 `role` 中残留的错误旧段号。
 */
export function recalibrateGraphNodeParaIndices(rawGraph, physicalParagraphs = [], calibratedParagraphs = []) {
  if (!rawGraph || typeof rawGraph !== 'object' || !Array.isArray(rawGraph.nodes) || !rawGraph.nodes.length) {
    return rawGraph;
  }
  const phys = segmentClassicalPhysicalParagraphs(physicalParagraphs);
  if (!phys.length) return rawGraph;

  const N = phys.length;
  const physCjk = phys.map((t) => extractCjkOnly(t));
  const paraG2 = physCjk.map((s) => collectNgrams(s, 2));
  const paraG3 = physCjk.map((s) => collectNgrams(s, 3));
  const paraG4 = physCjk.map((s) => collectNgrams(s, 4));

  const buildDf = (sets) => {
    const df = new Map();
    for (const st of sets) {
      for (const g of st) df.set(g, (df.get(g) || 0) + 1);
    }
    return df;
  };
  const df2 = buildDf(paraG2);
  const df3 = buildDf(paraG3);
  const df4 = buildDf(paraG4);

  const hlQuotesByPara = new Map();
  for (const p of Array.isArray(calibratedParagraphs) ? calibratedParagraphs : []) {
    if (!p || !Number.isFinite(Number(p.paraIndex))) continue;
    hlQuotesByPara.set(
      Number(p.paraIndex),
      (Array.isArray(p.highlights) ? p.highlights : []).map((h) => extractCjkOnly(h?.quote)).filter((q) => q.length >= 3)
    );
  }

  const extractCandidateAnchors = (nd) => {
    const anchors = [];
    const combined = [nd.quote || '', nd.title || '', nd.summary || ''].filter(Boolean).join(' ');
    for (const m of combined.matchAll(/[「“"『]([^」”"』]{2,36})[」”"』]/g)) {
      if (m[1]) anchors.push(m[1].trim());
    }
    if (nd.quote) anchors.push(String(nd.quote).trim());
    for (const seg of `${nd.title || ''}，${nd.summary || ''}`.split(/[，。！？；：、·/\s—\-（）()]+/)) {
      const s = seg.trim();
      if (extractCjkOnly(s).length >= 3) anchors.push(s);
    }
    return [...new Set(anchors)];
  };

  const scoreNodeAgainstParas = (nd) => {
    const scores = new Array(N).fill(0);
    const anchors = extractCandidateAnchors(nd);

    // 1. 直接引用句/核心短语精准命中（最强证据）
    for (const anc of anchors) {
      const cjkLen = extractCjkOnly(anc).length;
      if (cjkLen < 3) continue;
      const matchedIdx = [];
      for (let i = 0; i < N; i += 1) {
        if (locateTolerantQuoteSpan(phys[i], anc)) matchedIdx.push(i);
      }
      if (matchedIdx.length === 1) {
        scores[matchedIdx[0]] += 120 + cjkLen * 8;
      } else if (matchedIdx.length > 1 && matchedIdx.length < N) {
        for (const idx of matchedIdx) scores[idx] += 30 + cjkLen * 3;
      }
    }

    // 2. IDF 加权汉字 2/3/4-gram 重合度（紧贴古文关键词）
    const nodeCjk = extractCjkOnly(`${nd.title || ''} ${nd.summary || ''} ${nd.quote || ''}`);
    const n4 = collectNgrams(nodeCjk, 4);
    const n3 = collectNgrams(nodeCjk, 3);
    const n2 = collectNgrams(nodeCjk, 2);

    for (let i = 0; i < N; i += 1) {
      for (const g of n4) {
        if (paraG4[i].has(g)) scores[i] += (df4.get(g) === 1 ? 14 : 4);
      }
      for (const g of n3) {
        if (paraG3[i].has(g)) scores[i] += (df3.get(g) === 1 ? 8 : 2);
      }
      for (const g of n2) {
        if (paraG2[i].has(g)) scores[i] += (df2.get(g) === 1 ? 3.5 : 0.6);
      }
      // 3. 与已归位的高亮原句重合加分
      const pHls = hlQuotesByPara.get(i + 1) || [];
      for (const hq of pHls) {
        if (hq.length >= 3 && nodeCjk.includes(hq.slice(0, Math.min(6, hq.length)))) {
          scores[i] += 12;
        }
      }
    }

    return scores;
  };

  const nodeAnalyses = rawGraph.nodes.map((nd) => {
    const scores = scoreNodeAgainstParas(nd);
    let bestIdx = 0;
    for (let i = 1; i < N; i += 1) {
      if (scores[i] > scores[bestIdx]) bestIdx = i;
    }
    const origRaw = Number(nd.paraIndex);
    const origValid = Number.isFinite(origRaw) && origRaw >= 1 && origRaw <= N;
    const claimed = origValid ? Math.round(origRaw) : 1;
    const bestPara = bestIdx + 1;
    const bestScore = scores[bestIdx];
    const claimedScore = scores[claimed - 1] || 0;

    let calibratedPara = claimed;
    if (!origValid && bestScore >= 3) {
      calibratedPara = bestPara;
    } else if (bestPara !== claimed && bestScore >= 6 && bestScore >= claimedScore * 1.4 + 3) {
      calibratedPara = bestPara;
    }
    return { nd, scores, bestPara, bestScore, calibratedPara };
  });

  // 若 N >= 2 且节点数 >= 2，但第一轮校准后全部节点仍塌缩在 paraIndex === 1，启用角色与顺序兜底
  const allCollapsedToOne = N >= 2 && nodeAnalyses.length >= 2 && nodeAnalyses.every((a) => a.calibratedPara === 1);
  if (allCollapsedToOne) {
    nodeAnalyses.forEach((a, idx) => {
      if (a.bestScore >= 2) {
        a.calibratedPara = a.bestPara;
        return;
      }
      const roleTitle = `${a.nd.role || ''} ${a.nd.title || ''}`;
      if (idx === nodeAnalyses.length - 1 && /归结|警示|收束|总结|借古讽今|对策|讽戒|卒章/.test(roleTitle)) {
        a.calibratedPara = N;
      } else if (idx === 0 && /总论点|提出|破谬|开篇|立论/.test(roleTitle)) {
        a.calibratedPara = 1;
      } else {
        a.calibratedPara = Math.min(N, Math.max(1, Math.round((idx / (nodeAnalyses.length - 1)) * (N - 1)) + 1));
      }
    });
  }

  const nextNodes = nodeAnalyses.map(({ nd, calibratedPara }) => {
    const finalPara = Math.max(1, Math.min(N, calibratedPara));
    const cleanedRole = String(nd.role || '')
      .replace(/^第\s*\d+\s*段\s*[·:：\-—]?\s*/, '')
      .trim();
    return {
      ...nd,
      paraIndex: finalPara,
      role: cleanedRole || `第${finalPara}段`,
    };
  });

  return {
    ...rawGraph,
    nodes: nextNodes,
  };
}

/**
 * 全站唯一文言文「结构网图分析」Prompt（录入处 API 与免 API 共用）：
 * 1. 彻底移除所有实词/虚词/词类活用（points）要求，让 AI 100% 专注论证结构、全段高亮与知识网图；
 * 2. 物理分段先行 + 显式段标硬锁定 `[第1段]` / `[第2段]` / `[第3段]`，明文要求 `paragraphs` 覆盖 `1..N` 每段、
 *    `graph.nodes` 严格标注各自所在 `[第X段]` 严禁全填 1，且并列/对比按横向并列分叉（同 row 不同 col + dashed 虚线边）输出；
 * 3. 多材料自动按材料一/材料二独立拆开，每份各自从 `[第1段]` 重新起算。
 */
export function buildClassicalStructurePrompt(passage = '', options = {}) {
  const isObj = passage && typeof passage === 'object' && !Array.isArray(passage);
  const rawText = isObj ? String(passage.rawText || passage.text || '').trim() : String(passage || '').trim();
  const structureType = String(options?.structureType || (isObj ? passage.structureType : '') || '').trim();
  const explicitPhys = Array.isArray(options?.physicalParagraphs) && options.physicalParagraphs.length
    ? segmentClassicalPhysicalParagraphs(options.physicalParagraphs)
    : (isObj && Array.isArray(passage.physicalParagraphs) && passage.physicalParagraphs.length
      ? segmentClassicalPhysicalParagraphs(passage.physicalParagraphs)
      : null);

  const mats = explicitPhys ? [] : splitClassicalMaterials(rawText);
  const isMulti = !explicitPhys && mats.length > 1;
  const lockedMeta = getClassicalStructureMeta(structureType);

  const structureSpec = CLASSICAL_ARGUMENT_STRUCTURES.map(
    (s) => `  - ${s.key}（${s.name}）：${s.promptFramework}`
  ).join('\n');

  const structureDirective = lockedMeta
    ? `- 【用户已指定论证结构】：本篇议论文已指定为 \`${lockedMeta.key}\`（${lockedMeta.name}），请直接按「${lockedMeta.name}」专属分析框架深析：${lockedMeta.promptFramework}`
    : '- 【自动判定唯一最优论证结构】：对每份议论文材料，先从下方 5 大论证结构中精准判定唯一最优 `structureType`，再严格按该类型的专属分析框架展开拆解：';

  let materialsSection = '';
  let paraCountHint = 'N';

  if (explicitPhys && explicitPhys.length) {
    paraCountHint = String(explicitPhys.length);
    const labeled = explicitPhys.map((p, i) => `[第${i + 1}段] ${p}`).join('\n');
    materialsSection = `\n【文言原文（已物理分段，共 ${explicitPhys.length} 段，段号不可更改）】\n${labeled.slice(0, 4200)}`;
  } else if (isMulti) {
    const matBlocks = mats.map((m, idx) => {
      const mParas = segmentClassicalPhysicalParagraphs(m.text);
      const labeled = mParas.length
        ? mParas.map((p, pIdx) => `[第${pIdx + 1}段] ${p}`).join('\n')
        : `[第1段] ${m.text}`;
      return `\n--- 第 ${idx + 1} 份（${m.label}${m.title && m.title !== m.label ? ` · ${m.title}` : ''}，共 ${Math.max(1, mParas.length)} 段） ---\n${labeled.slice(0, 2200)}`;
    });
    materialsSection = [
      `\n【已自动切分为 ${mats.length} 份独立文言材料（严禁合并分析，必须在 materials[] 中逐篇独立输出；每份材料均已标注不可更改的 [第1段]..[第N段]）】`,
      ...matBlocks,
    ].join('\n');
  } else if (rawText) {
    const paras = segmentClassicalPhysicalParagraphs(rawText);
    paraCountHint = String(Math.max(1, paras.length));
    const labeled = paras.length
      ? paras.map((p, i) => `[第${i + 1}段] ${p}`).join('\n')
      : `[第1段] ${rawText}`;
    materialsSection = `\n【文言原文（已物理分段，共 ${Math.max(1, paras.length)} 段，段号不可更改）】\n${labeled.slice(0, 4200)}`;
  } else {
    materialsSection = '\n请结合所附图片先按自然段编号为 [第1段]、[第2段]……再完成论证结构与知识网图拆解（若含多材料，必须按 materials[] 分别输出）。';
  }

  return [
    '你是高中高考文言文结构精读专家。请按以下规则输出严格合法的 JSON（不要输出多余解释、不要表格、不要 Markdown 围栏外的闲话；本通道仅做结构精读，无需输出任何字词释义）：',
    '',
    '【1. 体裁识别与化繁就简原则（极重要）】',
    '- 自动判断是单篇还是多材料（含“材料一/材料二”或“【甲】/【乙】”等即为 `genre: "multi"`）。',
    '- 单篇或每则子材料按体裁归类：`narrative`（史传）/ `history_argument`（史论）/ `political_argument`（政论）/ `memorial`（奏疏）/ `essay`（杂记）。',
    '- 呈现形态 `layout` 仅允许 `"chain"` 或 `"graph"`：',
    '  * 默认优先 `"chain"`（简洁链路）：史传事件链、杂记（缘起→摹景→生议）、递进/由事及理议论、单线劝谏奏疏一律用 `"chain"`。',
    '  * 仅在确有必要时才用 `"graph"`（结构网图）：存在真实 1对多 分叉、多对1 汇聚、并列分论点（`total_parallel`）、正反对比（`contrast`）、先破后立（`refute_establish`）或分条献策奏疏（一曰/二曰/三曰）。严禁为了画网图硬凑连线。',
    '  * 使用 `"graph"` 时，并列/对比/破立对照节点必须通过不同 `branchGroup`（或同 `row` 不同 `col`）实现**横向并列分叉**，并可用 `dashed` 虚线边表示对照关系。',
    '- 议论文若契合 5 大经典结构，标注 `argType`（`total_parallel` / `refute_establish` / `contrast` / `story_to_reason` / `progressive`）：',
    structureDirective,
    structureSpec,
    '- 奏疏额外提供 `memorialContext`（进谏对象 `target` + 劝谏策略 `strategy`，提示区分客套铺垫与真实进谏）。',
    '',
    '【2. 切片、物理段号锁定与白话译文】',
    `- 原文共有 ${paraCountHint} 段，已用 \`[第1段]\`、\`[第2段]\`、\`[第3段]\`……显式标定，**绝对不可合并或改动段号**！每个切片的 \`paraIdx\`（0起）与网图节点段号必须如实对应实际段落，**严禁全部填 1**！`,
    '- 每个切片 `block` 含：`id`、`paraIdx`、`title`（含序号与短题）、`stage`（仅从封闭白名单选取，**严禁自造**）、`summary`（10字左右核心概括，禁止套话：' + CLASSICAL_CLICHE_BLACKLIST.join('、') + '）、`text`（原文片段，不可含 `[第X段]` 标记）、`translation`（对应简明白话译文，供前端按需折叠展开）、`traits`（仅史传填 1~2 个品质词，其余留空数组）、`branchGroup`（仅真分叉/并列/对立时填写分组名，否则留空字符串）、`crossRef`（仅多材料精准呼应时填写，否则置 null）、`keySentences`（可选数组：中心论点/分论点整句摘录）。',
    '- **`keySentences` 中心论点与分论点整句摘录铁律**：凡涉及议论、史论（`history_argument`）、政论（`political_argument`）、奏疏（`memorial`）或杂记“生议”部分，以及**史传（`narrative`）人物对话中明确提出核心主张或道理的关键句（如“夫济大事必以人为本”）**，必须在对应 `block` 的 `keySentences` 中精确摘出**中心论点/核心主张（`role: "main_thesis"`）**与**分论点（`role: "sub_thesis"`）**的完整原句 `quote`（必须逐字忠于原文，严禁改写或缩略），并附一句简短 `note`（如“总起立论”“第一层分论点”“人物核心主张”）；纯记事、写景或举例句严禁放入 `keySentences`。',
    `- \`stage\` 封闭白名单（严格 10 项，管“这一块自身干什么”，严禁自造或输出旧词）：叙事类 \`起因 / 经过 / 转折点 / 结局 / 评点\`；说理类 \`立论 / 分论 / 论据 / 反驳 / 归结\`（白名单全集：${[...STAGE_WHITELIST].join(' / ')}）。`,
    `- \`edges.relation\` 封闭白名单（严格 14 项，管“两块之间的逻辑”，严禁自造或输出 \`应问\` / \`设喻推进\` / \`转折应对\` / \`正反对照\` / \`归结主旨\` 等旧词）：${[...EDGE_RELATION_WHITELIST].join(' / ')}。`,
    '  * 推进与并列：时间先后或正常一问一答用 `顺承`（前端仅画细竖线与小箭头，不标文字胶囊）；平行分说、可换顺序用 `并列`；由浅入深、层层加重用 `递进`；',
    '  * 展开与支撑：细节铺陈用 `解说`；真实史实/名言作证用 `例证`；比喻/寓言打比方用 `设喻`；',
    '  * 转折与对照：突变/逆转用 `转折`；先退一步再拐回（虽……然……）用 `让步`；两事/正反/古今并排比较用 `对比`；先驳旧说再立己见用 `破立`；',
    '  * 因果与收束：前因导致行动或结果用 `因果`；“若……则……”推演后果用 `假设`；叙事写景转入发议论用 `转入议论`；收拢全文点明主旨用 `总结`。',
    '- **【跨区一致性铁律（严禁顶栏/节点/抓手打架）】**：',
    '  * **单源主链强制一致**：在多材料 `multiOverview.comparisons`（如“体裁与表达机制”）与单篇 `examTip`（“答题抓手”）中，凡概括某则材料的四字/短语脉络链（如 `“问计—献策—归贤—破齐”`），**必须全篇共用同一组词序**，严禁顶栏写一套、答题抓手又换另一套。',
    '  * **抓手与节点内容对应**：`examTip` 中点出的核心并列实体（如“秦、楚、三晋”等），必须在对应节点 `summary` 中至少简要呼应一次，避免底部抓手突然出现上方未提及的细节。',
    '',
    '【3. 精准句内标志词与 △ 隐性断点（严禁乱标实义词，严禁自造标签）】',
    '每个 `block` 的 `markers` 仅标注真正承担结构切分或逻辑推进作用的短词（仅截取 **1～4 字** 的标志词本身，严禁把整句标成逻辑词），分为 5 类：',
    '- `time_office`（时间/官职转换）：寻、既而、岁余、初、拜、除、迁、徙、谪、致仕、赞曰、论曰',
    '- `thesis_tone`（论点引导/关键论断与反诘语气词）：夫、盖、诚、且夫、窃以为、愚以为、臣闻、故、是以、然则、由是观之、也/焉/耳/矣/岂非/何哉（仅标核心论断句，勿满屏标）',
    '- `transition`（转换/连词）：然、然而、虽、顾、特、独、而(仅转折义)、因、遂、则、于是、且、况、抑、使、若、苟、窃恐、愿陛下',
    '- `scene_to_arg`（杂记由景入议）：嗟夫、于是余有叹焉 等',
    '  * 以上 4 类必须给出 `term`（1～4 字）和包含该词的原文短语 `context`（4~8字，用于句内唯一精确定位），及一句话 `note`。',
    '- `implicit_break`（△ 隐性断点）：当译文必须补出“但是/然而/于是/因此/却”、而原文该句缝省掉了显性连词时标注，给出 `afterText`（断点前 3~6 字原文）、`impliedWord`（译文补出的逻辑词）、`logicType`（隐含转折/隐含因果/隐含承接）、`reason`（一句话上下文依据）。',
    '',
    '【4. 多材料规则（不强行一一对应）】',
    '- **纯净标题铁律（严禁含作者/朝代/年份）**：顶层 `title` 与各 `materials[i].label` 只写纯净篇名/出处（如 `"《十渐不克终疏》"`、`"《史记·李将军列传》 ＋ 《读通鉴论》"`），**严禁包含作者姓名、朝代或年份**（不要输出 `[唐]魏征`、`宋·司马光`、`（陈寿）`、`2024年` 等）。',
    '- `genre="multi"` 时，顶层 `title` 与各材料 `label` 必须严格写全：',
    '  * 每个 `materials[i].label` 必须写清各自纯净篇名/出处（如 `"材料一 · 《史记·李将军列传》"`、`"材料二 · 《读通鉴论》"`），并尽量填写对应 `title` / `source`；',
    '  * 顶层 `title` 必须同时包含全部材料纯净篇名，用 ` ＋ ` 连接（如 `"《史记·李将军列传》 ＋ 《读通鉴论》"`），**严禁只写材料一的篇名**。',
    '- `genre="multi"` 时，顶部输出 `multiOverview`：',
    `  * \`comboType\`（${[...MULTI_COMBO_WHITELIST].join(' / ')}）`,
    `  * \`relevance\`（${[...MULTI_RELEVANCE_WHITELIST].join(' / ')}）`,
    '  * `summary`（用简洁的一句话说清几则材料的整体联系）',
    '  * `comparisons`（1~3 条极简对照 `{ "dimension", "detail" }`，如共同焦点、侧重或评判尺度差异）',
    '  * `examTip`（一句话简答题抓手）',
    '- `materials` 数组中每则材料各自输出自己最简洁的 `chain` 或 `graph`；严禁强行凑 1 对 1 连线。仅当某块确实精准评点/呼应另一则材料的某个具体块时，才在该块上挂可选字段 `crossRef: { targetMaterialId, targetBlockId, label }`（如 `"评材料一·事2"`），否则置 `null`。',
    '',
    '【5. 并列多论据全覆盖与标准语文封闭口径（防漏标防空套）】',
    '- **并列多论据防漏铁律**：凡一段内并列出现多个史例、事例或分论点，必须逐条呈现或拆块覆盖，**严禁只标第 1 个当代表**、严禁用 `……` 跳字合并多个事例。**Few-shot 正例**：若原文依次举「汤武以百里昌」「桀纣以天下亡」「燕昭以破齐存」「管仲以霸诸侯」4 个史例，4 条必须逐一完整呈现，**严禁只保留**第 1 条，**一条都不能少**。',
    '- 涉及议论文细分归类时，标准口径统一为：`逻辑词·因果` / `逻辑词·转折` / `逻辑词·归结`、`论据·史例` / `论据·事例` / `论据·引证`、`论证·对比` / `论证·比喻` / `论证·类比`，严禁自造非标准类别。',
    '',
    '【严格 JSON 输出格式（单篇示例）】',
    '{',
    '  "title": "纯净篇名或文末出处名（如《六国论》《十渐不克终疏》，严禁含作者/朝代/年份）",',
    '  "source": "作者/朝代或出处",',
    '  "genre": "narrative | history_argument | political_argument | memorial | essay",',
    `  "argType": "${lockedMeta ? lockedMeta.key : 'total_parallel | refute_establish | contrast | story_to_reason | progressive（非议论文留空字符串）'}",`,
    '  "layout": "chain | graph",',
    '  "memorialContext": { "target": "仅奏疏填写进谏对象，其余置 null", "strategy": "劝谏策略" },',
    '  "blocks": [',
    '    {',
    '      "id": "b1",',
    '      "paraIdx": 0,',
    '      "title": "1. 块短题",',
    '      "stage": "从 stage 封闭白名单选取",',
    '      "summary": "10字左右核心概括",',
    '      "text": "该切片对应原文片段",',
    '      "translation": "简明白话译文",',
    '      "traits": [],',
    '      "branchGroup": "",',
    '      "crossRef": null,',
    '      "keySentences": [',
    '        { "role": "main_thesis", "quote": "逐字忠于原文的完整中心论点句（分论点填 sub_thesis；纯记事举例句留空数组）", "note": "总起立论" }',
    '      ],',
    '      "markers": [',
    '        { "category": "transition", "term": "然", "context": "然则诸侯之地", "note": "转折推进至核心推论" },',
    '        { "category": "implicit_break", "afterText": "弊在赂秦。", "impliedWord": "然而", "logicType": "隐含转折", "reason": "下句紧接设问反诘" }',
    '      ]',
    '    }',
    '  ],',
    '  "edges": [',
    '    { "from": "b1", "to": "b2", "relation": "顺承" }',
    '  ],',
    '  "examTip": "一句话审题/答题抓手"',
    '}',
    '',
    '【多材料 JSON 输出骨架（genre="multi" 时使用）】',
    '{',
    '  "title": "《史记·李将军列传》 ＋ 《读通鉴论》（必须包含全部材料篇名，用 ＋ 连接，严禁只写材料一）",',
    '  "genre": "multi",',
    '  "multiOverview": {',
    '    "comboType": "纪传+史论 | 同人双评 | 跨代并置 | 其他多材",',
    '    "relevance": "强挂钩 | 局部呼应 | 平行并置",',
    '    "summary": "一句话说清几则材料的整体联系",',
    '    "comparisons": [{ "dimension": "共同焦点/侧重差异", "detail": "极简对照说明" }],',
    '    "examTip": "一句话简答题抓手"',
    '  },',
    '  "materials": [',
    '    { "id": "m1", "label": "材料一 · 《史记·李将军列传》", "title": "《史记·李将军列传》", "source": "《史记·李将军列传》", "genre": "narrative", "layout": "chain", "blocks": [], "edges": [], "examTip": "" },',
    '    { "id": "m2", "label": "材料二 · 《读通鉴论》", "title": "《读通鉴论》", "source": "《读通鉴论》", "genre": "history_argument", "layout": "chain", "blocks": [], "edges": [], "examTip": "" }',
    '  ]',
    '}',
    materialsSection,
  ].join('\n');
}

/**
 * 解析文言文「结构网图分析」返回 JSON，并执行双重物理段号校准：
 * 1. 高亮跨段归位：把 AI 误塞进第 1 段的第 2、3 段原句自动归位到其真实物理段；
 * 2. 网图节点段号校准：把 AI 误标（如全标 1 或第 3 段标 2）的节点自动校准回真实物理段号；
 * 3. 本通道严禁附带或覆盖词句考点（points 恒为空数组 []）。
 */
export function parseClassicalStructureResponse(rawText, physicalParagraphsInput = [], options = {}) {
  const res = parseTolerantJson(rawText, { expect: 'object', label: '文言文结构网图 JSON' });
  if (!res.ok) return { ok: false, error: res.error };
  const obj = res.data;

  // 解析参考物理分段（支持单篇 string[]、多材料 string[][] 或原始全文字符串）
  let perMatPhysical = [];
  let fallbackMats = [];
  if (Array.isArray(physicalParagraphsInput) && physicalParagraphsInput.length) {
    if (Array.isArray(physicalParagraphsInput[0])) {
      perMatPhysical = physicalParagraphsInput.map((arr) => segmentClassicalPhysicalParagraphs(arr));
      fallbackMats = perMatPhysical.map((arr, idx) => ({
        label: perMatPhysical.length > 1 ? `材料${idx + 1}` : '全文',
        title: '',
        text: arr.join('\n\n'),
        physicalParagraphs: arr,
      }));
    } else {
      const singlePhys = segmentClassicalPhysicalParagraphs(physicalParagraphsInput);
      perMatPhysical = [singlePhys];
      fallbackMats = [{ label: '全文', title: '', text: singlePhys.join('\n\n'), physicalParagraphs: singlePhys }];
    }
  } else if (typeof physicalParagraphsInput === 'string' && physicalParagraphsInput.trim()) {
    const splitMats = splitClassicalMaterials(physicalParagraphsInput);
    fallbackMats = splitMats.map((m) => {
      const phys = segmentClassicalPhysicalParagraphs(m.text);
      return { ...m, text: phys.join('\n\n') || m.text, physicalParagraphs: phys };
    });
    perMatPhysical = fallbackMats.map((m) => m.physicalParagraphs);
  }

  // V3 协议载荷优先走 normalizeClassicalAnalysis（支持 6 类体裁、化繁就简 chain/graph、多材料与句内标志词/△断点）
  if (isV3ClassicalPayload(obj)) {
    const v3 = normalizeClassicalAnalysis(obj);
    if (v3.genre === 'multi') {
      const matTexts = v3.materials.map((m) => {
        const blkTxt = m.blocks.map((b) => b.text).filter(Boolean).join('\n');
        return `${m.label}\n${blkTxt}`;
      });
      const combinedText = matTexts.filter(Boolean).join('\n\n')
        || fallbackMats.map((m) => `${m.label}\n${m.text}`).join('\n\n');
      const physAll = perMatPhysical.flat().filter(Boolean);
      const fallbackTitle = formatClassicalDisplayTitle(
        v3,
        options?.defaultTitle || '多材料文言精读'
      );
      const flowSummary = v3.multiOverview?.summary
        || v3.materials.map((m) => `${m.label}(${GENRE_LABELS[m.genre] || m.genre})`).join(' ｜ ');

      const unifiedMat = {
        label: '多材料',
        title: fallbackTitle,
        source: v3.source || v3.materials.map((m) => m.source).filter(Boolean).join(' / '),
        text: combinedText,
        physicalParagraphs: physAll.length ? physAll : v3.materials.flatMap((m) => m.blocks.map((b) => b.text).filter(Boolean)),
        structureType: '',
        structureLabel: v3.multiOverview?.comboType || '多材料',
        genre: 'multi',
        genreLabel: `${GENRE_LABELS.multi} · ${v3.multiOverview?.comboType || '其他多材'}`,
        structureModel: 'multi',
        structureModelLabel: v3.multiOverview?.comboType || '多材料',
        isArgumentative: true,
        includeInLibrary: true,
        summary: v3.multiOverview?.summary || '',
        flowSummary,
        thread: flowSummary,
        thesis: v3.multiOverview?.summary || '',
        thesisQuote: '',
        thesisSummary: v3.multiOverview?.summary || '',
        thesisObj: { quote: '', summary: v3.multiOverview?.summary || '' },
        flowChain: [],
        paragraphs: [],
        graph: null,
        layers: [],
        layerTitles: [],
        diagram: null,
        argumentGraph: null,
        boneProfile: null,
        skeleton: null,
        analysisV3: v3,
        structure: { analysisV3: v3, summary: v3.multiOverview?.summary || '', flowSummary },
        points: [],
        clicheWarnings: [],
      };

      return {
        ok: true,
        data: {
          ...unifiedMat,
          materials: [unifiedMat],
          isMultiMaterial: true,
        },
      };
    }

    // 单篇 V3 结构
    const refPhys = perMatPhysical[0]?.length
      ? perMatPhysical[0]
      : v3.blocks.map((b) => b.text).filter(Boolean);
    const v3Title = formatClassicalDisplayTitle(v3, String(obj.title || options?.defaultTitle || '').trim());
    const v3Source = v3.source || String(obj.source || '').trim();
    const v3Graph = v3.layout === 'graph' ? buildV3GraphData(v3) : null;
    const flowSummary = v3.blocks.map((b) => b.summary || b.title).filter(Boolean).join(' → ');
    const stMeta = getClassicalStructureMeta(v3.argType);
    const genreLbl = GENRE_LABELS[v3.genre] || '文言精读';
    const v3Text = refPhys.length ? refPhys.join('\n\n') : v3.blocks.map((b) => b.text).filter(Boolean).join('\n\n');

    const singleMat = {
      label: v3.label || '全文',
      title: v3Title,
      source: v3Source,
      text: v3Text,
      physicalParagraphs: refPhys,
      structureType: v3.argType || '',
      structureLabel: stMeta?.name || genreLbl,
      genre: v3.genre,
      genreLabel: stMeta ? `${genreLbl} · ${stMeta.name}` : genreLbl,
      structureModel: v3.argType || v3.genre,
      structureModelLabel: stMeta?.name || genreLbl,
      isArgumentative: true,
      includeInLibrary: true,
      summary: v3.examTip || v3.blocks[0]?.summary || '',
      flowSummary,
      thread: flowSummary,
      thesis: v3.blocks.find((b) => b.stage === '总论点')?.summary || v3.blocks[0]?.summary || '',
      thesisQuote: v3.blocks.find((b) => b.stage === '总论点')?.text || '',
      thesisSummary: v3.examTip || v3.blocks[0]?.summary || '',
      thesisObj: {
        quote: v3.blocks.find((b) => b.stage === '总论点')?.text || '',
        summary: v3.blocks.find((b) => b.stage === '总论点')?.summary || v3.examTip || '',
      },
      flowChain: v3.blocks.map((b) => b.title).filter(Boolean),
      paragraphs: [],
      graph: v3Graph,
      layers: [],
      layerTitles: v3.blocks.map((b) => b.title),
      diagram: null,
      argumentGraph: null,
      boneProfile: null,
      skeleton: null,
      analysisV3: v3,
      structure: {
        analysisV3: v3,
        structureType: v3.argType || '',
        flowSummary,
        thread: flowSummary,
        physicalParagraphs: refPhys,
        graph: v3Graph,
      },
      points: [],
      clicheWarnings: [],
    };

    return {
      ok: true,
      data: {
        ...singleMat,
        materials: [singleMat],
        isMultiMaterial: false,
      },
    };
  }

  const isMultiPayload = Array.isArray(obj.materials) && obj.materials.length > 0;
  const rawMaterials = isMultiPayload ? obj.materials : [obj];

  const materials = rawMaterials
    .filter((m) => m && typeof m === 'object')
    .map((m, idx) => {
      const base = normalizeDiagnosisMaterial(m, idx, fallbackMats);
      const refPhys = perMatPhysical[idx]?.length
        ? perMatPhysical[idx]
        : (base.text ? segmentClassicalPhysicalParagraphs(base.text) : (base.paragraphs.map((p) => p.text).filter(Boolean)));

      const structObj = m.structure && typeof m.structure === 'object' ? m.structure : null;
      const srcStruct = structObj || m;
      const calibratedParagraphs = base.isArgumentative
        ? recalibrateParagraphHighlights(srcStruct.paragraphs, refPhys, base.layers)
        : [];
      const calibratedGraph = base.isArgumentative && base.graph
        ? recalibrateGraphNodeParaIndices(base.graph, refPhys, calibratedParagraphs)
        : base.graph;

      const flowSummary = base.flowSummary || (
        calibratedGraph?.nodes?.length
          ? calibratedGraph.nodes.map((n) => `第${n.paraIndex}段·${n.role || n.title}`).join(' → ')
          : ''
      );

      const calibratedStructure = base.isArgumentative
        ? {
            ...(base.structure || {}),
            structureType: base.structureType,
            flowSummary,
            thread: flowSummary,
            physicalParagraphs: refPhys,
            paragraphs: calibratedParagraphs,
            graph: calibratedGraph,
            skeleton: base.skeleton,
          }
        : null;

      return {
        ...base,
        text: refPhys.length ? refPhys.join('\n\n') : base.text,
        physicalParagraphs: refPhys,
        paragraphs: calibratedParagraphs,
        graph: calibratedGraph,
        flowSummary,
        thread: flowSummary,
        structure: calibratedStructure,
        // 结构通道绝不夹带实词考点
        points: [],
      };    });

  if (!materials.length) {
    return { ok: false, error: '未解析到有效的文言文结构分析内容（materials 为空）' };
  }

  const hasAnyStruct = materials.some(
    (m) => m.isArgumentative === false || m.graph || m.paragraphs.length || m.layers.length || m.diagram || m.argumentGraph
  );
  if (!hasAnyStruct) {
    return { ok: false, error: '未解析到有效的结构网图（graph）或段落高亮（paragraphs）字段，请检查是否误粘贴了实词 JSON' };
  }

  const primary = materials.find((m) => m.isArgumentative) || materials[0];
  const allCliches = [...new Set(materials.flatMap((m) => m.clicheWarnings))];

  return {
    ok: true,
    data: {
      title: String(obj.title || primary.title || options?.defaultTitle || '').trim(),
      source: String(obj.source || primary.source || '').trim(),
      structureType: primary.structureType,
      structureLabel: primary.structureLabel,
      genre: primary.genre,
      structureModel: primary.structureModel,
      structureModelLabel: primary.structureModelLabel,
      isArgumentative: primary.isArgumentative,
      summary: primary.summary,
      flowChain: primary.flowChain,
      flowSummary: primary.flowSummary,
      thesis: primary.thesis,
      thesisQuote: primary.thesisQuote,
      thesisSummary: primary.thesisSummary,
      thesisObj: primary.thesisObj,
      thread: primary.thread,
      boneProfile: primary.boneProfile,
      skeleton: primary.skeleton,
      physicalParagraphs: primary.physicalParagraphs,
      paragraphs: primary.paragraphs,
      graph: primary.graph,
      layers: primary.layers,
      layerTitles: primary.layerTitles,
      diagram: primary.diagram,
      argumentGraph: primary.argumentGraph,
      points: [],
      clicheWarnings: allCliches,
      materials,
      isMultiMaterial: materials.length > 1,
    },
  };
}

/**
 * 独立极简「核心实词抽取」Prompt（录入处 API 与免 API 共用 · 省 Token）：
 * - 仅筛选 4~8 个核心实词 / 虚词 / 词类活用 / 特殊句式；
 * - 继续严禁抽取人名、地名、年号、官职等专有名词单字；
 * - 绝不附带结构图、段落高亮或论证分析，大幅节省 Token。
 */
export function buildClassicalPointsPrompt(passage = '') {
  const isObj = passage && typeof passage === 'object' && !Array.isArray(passage);
  const rawText = isObj ? String(passage.rawText || passage.text || '').trim() : String(passage || '').trim();
  const mats = splitClassicalMaterials(rawText);
  const isMulti = mats.length > 1;

  const textSection = rawText
    ? (isMulti
      ? [
          `\n【已自动切分为 ${mats.length} 份独立文言材料（请在 materials[] 中逐份输出核心词句卡）】`,
          ...mats.map((m, idx) => `\n--- 第 ${idx + 1} 份（${m.label}${m.title && m.title !== m.label ? ` · ${m.title}` : ''}） ---\n${m.text.slice(0, 2200)}`),
        ].join('\n')
      : `\n【文言原文】\n${rawText.slice(0, 4000)}`)
    : '\n请结合所附图片直接识别文言原文，并仅抽取核心词句考点。';

  return [
    '你是高中语文文言文字词考点精筛导师。请**只抽取考场核心词句卡**，绝对不要做文章结构分析、不要输出段落高亮或结构图，只输出合法 JSON 对象（不要 Markdown 围栏与多余解释）：',
    '',
    '【核心筛选铁律（极简高质 · 省 Token）】',
    '1. 每份材料仅筛选 **4~8 个** 考场高频易错点，覆盖四类：核心实词（`shici`）、重点虚词（`xuci`）、词类活用（`huoyong`）、特殊句式（`syntax`）；',
    '2. **白区禁抽红线**：严禁抽取人名、地名、年号、官职等专有名词中的单字（如太守、刺史、咸阳、建安、齐王、天下、百姓等一律跳过）；',
    '3. 每条必须给出：**包含该词的原文短句**（`sentence`）、**当前语境义**（`meaning`，非泛泛字典义）与**考场易错点**（`misconception`）。',
    '',
    '【严格 JSON 输出格式】',
    '{',
    '  "materials": [',
    '    {',
    '      "label": "全文（多材料填 材料一 / 材料二）",',
    '      "title": "篇名或文末出处名（如《琴说》《明史稿·刘实传》）",',
    '      "source": "作者或出处",',
    '      "points": [',
    '        { "term": "字词或句段", "category": "shici|xuci|huoyong|syntax", "sentence": "包含该词的原句", "meaning": "当前语境义", "misconception": "易错点" }',
    '      ]',
    '    }',
    '  ]',
    '}',
    textSection,
  ].join('\n');
}

/**
 * 解析文言文「核心实词抽取」独立通道返回 JSON：
 * - 兼容 `{ materials: [...] }`、`{ title, points: [...] }` 与纯数组 `[{ term, ... }]`；
 * - 自动执行白区过滤（剔除人名/地名/年号/官职/浅白词，每份最多保留 8 条）；
 * - 绝不产出任何精读结构（`structure: null`，`isArgumentative: false`，`includeInLibrary: false`）。
 */
export function parseClassicalPointsResponse(rawText, fallbackRawProse = '') {
  const res = parseTolerantJson(rawText, { expect: 'any', label: '文言文核心实词 JSON' });
  if (!res.ok) return { ok: false, error: res.error };
  const parsed = res.data;

  const fallbackMats = splitClassicalMaterials(fallbackRawProse);
  let rawMaterials = [];
  if (Array.isArray(parsed)) {
    rawMaterials = [{ label: '全文', title: fallbackMats[0]?.title || '', source: '', points: parsed }];
  } else if (Array.isArray(parsed?.materials) && parsed.materials.length) {
    rawMaterials = parsed.materials.filter((m) => m && typeof m === 'object');
  } else if (parsed && typeof parsed === 'object') {
    rawMaterials = [parsed];
  }

  const normalizePointCategory = (raw) => {
    const s = String(raw || '').trim().toLowerCase();
    if (s === 'xuci' || s.includes('虚词')) return 'xuci';
    if (s === 'huoyong' || s.includes('活用') || s.includes('使动') || s.includes('意动')) return 'huoyong';
    if (s === 'syntax' || s.includes('句式') || s.includes('倒装') || s.includes('被动') || s.includes('省略')) return 'syntax';
    return 'shici';
  };

  const materials = rawMaterials.map((m, idx) => {
    const fb = fallbackMats[idx] || fallbackMats[0] || null;
    const rawPts = Array.isArray(m.points)
      ? m.points
      : Array.isArray(m.corePoints)
        ? m.corePoints
        : Array.isArray(m.keyPoints)
          ? m.keyPoints
          : [];
    const normalizedRaw = rawPts
      .filter((p) => p && typeof p === 'object')
      .map((p) => ({
        term: String(p.term || p.word || p.focus || '').trim(),
        category: normalizePointCategory(p.category || p.type),
        sentence: String(p.sentence || p.quote || p.context || '').trim(),
        meaning: String(p.meaning || p.answer || p.explain || '').trim(),
        misconception: String(p.misconception || p.trap || p.surface || '').trim(),
      }))
      .filter((p) => p.term && p.meaning);

    const matText = String(m.text || fb?.text || fallbackRawProse || '').trim();
    const filtered = filterClassicalWhiteZoneCorePoints(matText, normalizedRaw, { maxCount: 8 });
    const label = String(m.label || fb?.label || (rawMaterials.length > 1 ? `材料${idx + 1}` : '全文')).trim();
    const title = String(m.title || fb?.title || (label !== '全文' ? label : '')).trim();
    const source = String(m.source || '').trim();

    return {
      label,
      title,
      source,
      text: matText,
      isArgumentative: false,
      includeInLibrary: false,
      structure: null,
      points: filtered,
    };
  });

  const allPoints = materials.flatMap((m) => m.points);
  if (!allPoints.length) {
    return { ok: false, error: '未解析到有效的核心实词/虚词/活用/句式考点（points 为空或全为白区专名）' };
  }

  return {
    ok: true,
    data: {
      title: String((!Array.isArray(parsed) && parsed?.title) || materials[0]?.title || '').trim(),
      source: String((!Array.isArray(parsed) && parsed?.source) || materials[0]?.source || '').trim(),
      points: allPoints,
      materials,
      isMultiMaterial: materials.length > 1,
    },
  };
}

function normalizeDiagnosisMaterial(rawMat, idx, fallbackMats = []) {
  const m = rawMat && typeof rawMat === 'object' ? rawMat : {};
  const fb = fallbackMats[idx] || null;

  const label = String(m.label || fb?.label || (fallbackMats.length > 1 ? `材料${idx + 1}` : '全文')).trim();
  const title = String(m.title || fb?.title || (label !== '全文' ? label : '')).trim();
  const source = String(m.source || '').trim();
  const text = String(m.text || m.rawText || fb?.text || '').trim();

  const structObj = m.structure && typeof m.structure === 'object' ? m.structure : null;
  const srcStruct = structObj || m;
  const structureType = normalizeClassicalStructureType(
    m.structureType ||
      structObj?.structureType ||
      srcStruct.graph?.layout ||
      srcStruct.diagram?.layout ||
      m.structureModel ||
      m.archetypeKey ||
      m.genre ||
      ''
  );
  const structureMeta = getClassicalStructureMeta(structureType);
  const legacyGenre = normalizeClassicalGenre(m.genre || m.structureModel || (structureType ? 'argument' : ''));

  const explicitNullStruct = Object.prototype.hasOwnProperty.call(m, 'structure') && m.structure === null;
  const hasExplicitStruct = Boolean(
    structObj ||
    structureType ||
    (Array.isArray(m.paragraphs) && m.paragraphs.length) ||
    (m.graph && typeof m.graph === 'object') ||
    (Array.isArray(m.layers) && m.layers.length) ||
    (m.diagram && typeof m.diagram === 'object') ||
    (m.argumentGraph && typeof m.argumentGraph === 'object')
  );
  const isArgumentative = typeof m.isArgumentative === 'boolean'
    ? m.isArgumentative
    : explicitNullStruct
      ? false
      : structureType
        ? true
        : legacyGenre === 'argument'
          ? true
          : (legacyGenre === 'biography' || legacyGenre === 'narrative')
            ? false
            : hasExplicitStruct;

  // 新协议显式标 isArgumentative:false 或 structure:null 时严格置空 structure；旧单篇 JSON 省略 isArgumentative 但自带 paragraphs/graph/layers/argumentGraph 时向后兼容保留
  const preserveStruct = isArgumentative || (typeof m.isArgumentative !== 'boolean' && !explicitNullStruct && hasExplicitStruct);

  const thesisNorm = preserveStruct ? normalizeClassicalThesis(srcStruct.thesis, srcStruct.summary) : { quote: '', summary: '', text: '' };
  const summary = preserveStruct ? String(srcStruct.summary || thesisNorm.summary || '').trim() : '';
  const thesis = preserveStruct ? thesisNorm.text : '';
  const flowChain = preserveStruct && Array.isArray(srcStruct.flowChain)
    ? srcStruct.flowChain.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  const flowSummary = preserveStruct
    ? (String(srcStruct.flowSummary || srcStruct.thread || '').trim() || (flowChain.length ? flowChain.join(' → ') : ''))
    : '';
  const thread = flowSummary;
  const boneProfile = preserveStruct && srcStruct.boneProfile && typeof srcStruct.boneProfile === 'object'
    ? srcStruct.boneProfile
    : null;
  // 极简照骨骨架（skeleton 字段）：可选，仅在议论文且 AI 显式输出时落盘；
  // 严格规整为 { opening, thesis, development[], ending: { label, text } }，任何字段缺失/越界都优雅降级。
  const skeleton = preserveStruct && srcStruct.skeleton && typeof srcStruct.skeleton === 'object'
    ? normalizeClassicalSkeleton(srcStruct.skeleton)
    : null;

  const layers = preserveStruct ? normalizeClassicalLayersV21(srcStruct.layers, structureType) : [];
  const paragraphs = preserveStruct
    ? normalizeClassicalParagraphsV22(srcStruct.paragraphs, layers)
    : [];
  const diagram = preserveStruct ? normalizeClassicalDiagram(srcStruct.diagram, structureType) : null;
  const graph = preserveStruct
    ? normalizeClassicalGraphV22(srcStruct.graph || diagram, structureType)
    : null;
  const argumentGraph = preserveStruct ? normalizeArgumentGraph(srcStruct.argumentGraph) : null;

  const rawPts = Array.isArray(m.points)
    ? m.points
    : Array.isArray(m.corePoints)
      ? m.corePoints
      : Array.isArray(m.keyPoints)
        ? m.keyPoints
        : [];
  const points = rawPts
    .filter((p) => p && typeof p === 'object' && String(p.term || '').trim())
    .map((p) => ({
      term: String(p.term || '').trim(),
      category: ['shici', 'huoyong', 'syntax', 'xuci'].includes(p.category) ? p.category : 'shici',
      sentence: String(p.sentence || '').trim(),
      meaning: String(p.meaning || '').trim(),
      misconception: String(p.misconception || '').trim(),
    }));

  const clicheSet = new Set();
  const checkTexts = [
    summary,
    thesis,
    flowSummary,
    ...flowChain,
    ...layers.flatMap((l) => [l.heading, l.corePoint, l.method, l.hinge, l.hooks || '']),
    ...(graph?.nodes || []).flatMap((n) => [n.role, n.title, n.summary]),
  ];
  for (const txt of checkTexts) {
    detectClassicalCliches(txt).forEach((w) => clicheSet.add(w));
  }

  const structure = isArgumentative
    ? {
        structureType,
        summary,
        thesis,
        thesisQuote: thesisNorm.quote,
        thesisSummary: thesisNorm.summary,
        thesisObj: { quote: thesisNorm.quote, summary: thesisNorm.summary },
        flowSummary,
        thread,
        flowChain,
        boneProfile,
        skeleton,
        paragraphs,
        graph,
        layers,
        layerTitles: layers.map((l) => l.heading || l.title),
        diagram,
        argumentGraph,
      }
    : null;

  return {
    label,
    title,
    source,
    text,
    structureType,
    structureLabel: structureMeta?.name || '',
    genre: legacyGenre || (isArgumentative ? 'argument' : ''),
    genreLabel: structureMeta?.name || (isArgumentative ? '议论' : '非议论'),
    structureModel: structureType || legacyGenre || (isArgumentative ? 'argument' : ''),
    structureModelLabel: structureMeta?.name || '',
    isArgumentative,
    includeInLibrary: isArgumentative,
    structure,
    summary,
    thesis,
    thesisQuote: thesisNorm.quote,
    thesisSummary: thesisNorm.summary,
    thesisObj: { quote: thesisNorm.quote, summary: thesisNorm.summary },
    flowSummary,
    thread,
    flowChain,
    boneProfile,
    skeleton,
    paragraphs,
    graph,
    layers,
    layerTitles: layers.map((l) => l.heading || l.title),
    diagram,
    argumentGraph,
    points,
    clicheWarnings: [...clicheSet],
  };
}

/**
 * 解析文言文 V2.2 AI / 免 API 诊断返回的 JSON（统一兼容 V2.2 paragraphs/graph、多材料 materials[] 及旧 V2.1/V2.0 格式）
 */
export function parseClassicalDiagnosisJson(rawText, fallbackRawProse = '') {
  const res = parseTolerantJson(rawText, { expect: 'object', label: '文言文精读 JSON' });
  if (!res.ok) return { ok: false, error: res.error };
  const obj = res.data;

  const fallbackMats = splitClassicalMaterials(fallbackRawProse);
  const isMultiPayload = Array.isArray(obj.materials) && obj.materials.length > 0;
  const rawMaterials = isMultiPayload ? obj.materials : [obj];

  const materials = rawMaterials
    .filter((m) => m && typeof m === 'object')
    .map((m, idx) => normalizeDiagnosisMaterial(m, idx, fallbackMats));

  if (!materials.length) {
    return { ok: false, error: '未解析到有效的文言文材料诊断内容（materials 为空）' };
  }

  const primary = materials.find((m) => m.isArgumentative) || materials[0];
  const allCliches = [...new Set(materials.flatMap((m) => m.clicheWarnings))];
  const allPoints = isMultiPayload ? materials.flatMap((m) => m.points) : primary.points;

  return {
    ok: true,
    data: {
      title: String(obj.title || primary.title || '').trim(),
      source: String(obj.source || primary.source || '').trim(),
      structureType: primary.structureType,
      structureLabel: primary.structureLabel,
      genre: primary.genre,
      structureModel: primary.structureModel,
      structureModelLabel: primary.structureModelLabel,
      isArgumentative: primary.isArgumentative,
      summary: primary.summary,
      flowChain: primary.flowChain,
      flowSummary: primary.flowSummary,
      thesis: primary.thesis,
      thesisQuote: primary.thesisQuote,
      thesisSummary: primary.thesisSummary,
      thesisObj: primary.thesisObj,
      thread: primary.thread,
      boneProfile: primary.boneProfile,
      skeleton: primary.skeleton,
      paragraphs: primary.paragraphs,
      graph: primary.graph,
      layers: primary.layers,
      layerTitles: primary.layerTitles,
      diagram: primary.diagram,
      argumentGraph: primary.argumentGraph,
      points: allPoints,
      clicheWarnings: allCliches,
      materials,
      isMultiMaterial: materials.length > 1,
    },
  };
}
