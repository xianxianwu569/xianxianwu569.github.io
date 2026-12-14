/**
 * 「模型错题库」四格决策卡、主配角分层索引、逐行遮罩接力与《个人高频触发词总表》引擎（Task 2）
 *
 * 纯函数优先，零 DOM 副作用，便于 Node 单元测试与 Task 3 复用。
 */
import { escapeHTML } from './dom.js';
import { renderRichText } from './tex.js';
import { cleanStudyText, isNoiseOrChapterLabel } from './text-clean.js';
import {
  PATHOLOGIES,
  PATHOLOGY_CODES,
  MATH_FIVE_GRIDS,
  DIFFICULTY_SCALE,
  getSubjectDictionary,
  normalizeSubjectKey,
} from './taxonomy-dictionary.js';
import { containsBannedFaultWord } from './bank-usage.js';
import { resolveProblemLeadModel, resolveProblemSupportModels } from './weakness-stats.js';

export const MISTAKE_STATUS_META = Object.freeze({
  inbox: { key: 'inbox', label: '待整理', short: '待整理', desc: '刚录入尚未补全双链决策的错题' },
  active: { key: 'active', label: '攻克中', short: '攻克中', desc: '正在检索轨攻坚的错题（占水位）' },
  mastered: { key: 'mastered', label: '已掌握', short: '已掌握', desc: '过关清出的历史错题（不占水位）' },
});

const PATHOLOGY_MAP = new Map(PATHOLOGIES.map((p) => [p.code, p]));

export function getPathologyMeta(code) {
  return PATHOLOGY_MAP.get(code) || PATHOLOGY_MAP.get('B_retrieval');
}

export function getDifficultyMeta(level) {
  const n = Math.max(1, Math.min(5, Math.round(Number(level) || 3)));
  return DIFFICULTY_SCALE.find((d) => d.level === n) || DIFFICULTY_SCALE[2];
}

function cleanArr(val) {
  if (Array.isArray(val)) return [...new Set(val.map((s) => String(s || '').trim()).filter(Boolean))];
  return [...new Set(String(val || '').split(/\n|；|;|、|,|，/).map((s) => s.trim()).filter(Boolean))];
}

/**
 * 从任意前台错题记录中规范化提取「四格决策卡」视图数据（向下兼容存量老错题）。
 */
export function normalizeMistakeCard(rec) {
  const data = rec?.data || {};
  const ext = rec?.mistakeCardExt || data?.mistakeCardExt || {};
  const fp = data?.fingerprint || {};
  const subject = normalizeSubjectKey(rec?.subject || data?.meta?.subject || fp?.subject) || 'physics';

  const leadModel = resolveProblemLeadModel(rec) || '未归类模型';
  const supportModels = resolveProblemSupportModels(rec);

  const pickCleanChain = (...candidates) => {
    for (const c of candidates) {
      const cleaned = cleanStudyText(c, { stripMarkdownHeading: true, stripTrailingDangle: false });
      if (cleaned && !isNoiseOrChapterLabel(cleaned)) return cleaned;
    }
    return '';
  };

  const wrongChain = pickCleanChain(
    ext.wrongChain,
    Array.isArray(data?.calculation?.pitfallSummary) ? data.calculation.pitfallSummary[0] : '',
    Array.isArray(fp.pitfalls) ? fp.pitfalls[0] : ''
  );

  const rightChain = pickCleanChain(
    ext.rightChain,
    fp.skeleton,
    data?.choice?.modeling?.motherModel,
    Array.isArray(data?.calculation?.derivation?.steps) ? data.calculation.derivation.steps[0]?.skeleton : ''
  );

  const triggerSignals = cleanArr(
    ext.triggerSignals?.length ? ext.triggerSignals : fp.triggerSignals
  )
    .map((s) => cleanStudyText(s, { stripTrailingDangle: false }))
    .filter((s) => s && !isNoiseOrChapterLabel(s));

  // 逐行遮罩接力步骤（优先读 mistakeCardExt.relaySteps，缺失时从既有精析推演兜底）
  let relaySteps = Array.isArray(ext.relaySteps)
    ? ext.relaySteps.map((s) => cleanStudyText(s, { stripMarkdownHeading: true, stripTrailingDangle: false })).filter((s) => s && !isNoiseOrChapterLabel(s))
    : [];
  if (!relaySteps.length && Array.isArray(data?.calculation?.derivation?.steps)) {
    relaySteps = data.calculation.derivation.steps
      .map((st) => cleanStudyText(st?.skeleton || st?.title || '', { stripMarkdownHeading: true, stripTrailingDangle: false }))
      .filter((s) => s && !isNoiseOrChapterLabel(s))
      .slice(0, 5);
  }
  if (!relaySteps.length && Array.isArray(data?.choice?.optionAnalyses)) {
    relaySteps = data.choice.optionAnalyses
      .map((oa) => cleanStudyText(`${oa.key} 项（${oa.verdict ? '✓' : '✗'}）：${(oa.derivation || []).join(' ')}`, { stripTrailingDangle: false }))
      .filter(Boolean)
      .slice(0, 5);
  }
  if (!relaySteps.length && rightChain) {
    relaySteps = [rightChain];
  }

  const rawStatus = String(ext.cardStatus || '').trim();
  const cardStatus = ['inbox', 'active', 'mastered'].includes(rawStatus)
    ? rawStatus
    : (wrongChain || rightChain || data?.calculation || data?.choice ? 'active' : 'inbox');

  const pathology = PATHOLOGY_CODES.includes(ext.pathology) ? ext.pathology : 'B_retrieval';
  const difficulty = Math.max(1, Math.min(5, Math.round(Number(ext.difficulty ?? fp.difficulty ?? 3) || 3)));

  // V2.0 物理专属工程字段（兼容旧记录：缺失时为空数组/空串，绝不造假）
  const freeConditions = cleanArr(ext.freeConditions);
  const interfaceCoupling = String(ext.interfaceCoupling || '').trim();
  const noModelSubfamily = String(ext.noModelSubfamily || '').trim();
  const processSegments = (Array.isArray(ext.processSegments) ? ext.processSegments : [])
    .filter((s) => s && typeof s === 'object')
    .map((s) => ({
      eventTrigger: String(s.eventTrigger || '').trim(),
      askedTarget: String(s.askedTarget || '').trim(),
      singleLaw: String(s.singleLaw || '').trim(),
    }))
    .filter((s) => s.eventTrigger || s.askedTarget || s.singleLaw);

  // V2.0 数学专属工程字段（兼容 ext 与 data.mathBook 双来源，缺失时诚实留空）
  const mb = data?.mathBook && typeof data.mathBook === 'object' ? data.mathBook : {};
  const validGridKeys = MATH_FIVE_GRIDS.map((g) => g.key);
  const mathGrid = validGridKeys.includes(String(ext.mathGrid || '').trim()) ? String(ext.mathGrid).trim() : '';
  const mathGridMeta = MATH_FIVE_GRIDS.find((g) => g.key === mathGrid) || null;
  const mathFaultDetail = String(ext.mathFaultDetail || '').trim();
  const expensiveQualifiers = cleanArr(ext.expensiveQualifiers);
  const rawTrace = Array.isArray(ext.conditionTrace) && ext.conditionTrace.length
    ? ext.conditionTrace
    : Array.isArray(mb.anchors)
      ? mb.anchors.map((a) => ({
          condition: a?.cue || '',
          translation: a?.translation || '',
          unused: /未用条件/.test(String(a?.why || '')),
        }))
      : [];
  const conditionTrace = rawTrace
    .filter((c) => c && typeof c === 'object')
    .map((c) => ({
      condition: String(c.condition || c.cue || '').trim(),
      translation: String(c.translation || '').trim(),
      unused: Boolean(c.unused),
    }))
    .filter((c) => c.condition || c.translation);

  const rawTrig = ext.triggerEntry && typeof ext.triggerEntry === 'object'
    ? ext.triggerEntry
    : Array.isArray(mb.toolbox) && mb.toolbox[0]
      ? {
          see: mb.toolbox[0].trigger || '',
          firstMove: mb.toolbox[0].name || '',
          cost: mb.toolbox[0].cost || '',
          failSignal: mb.toolbox[0].failSignal || '',
        }
      : null;
  const triggerEntry = rawTrig && (rawTrig.see || rawTrig.firstMove || rawTrig.failSignal)
    ? {
        see: String(rawTrig.see || '').trim(),
        firstMove: String(rawTrig.firstMove || '').trim(),
        cost: String(rawTrig.cost || '').trim(),
        failSignal: String(rawTrig.failSignal || '').trim(),
      }
    : null;

  const rawGap = (ext.decisionGap && typeof ext.decisionGap === 'object' ? ext.decisionGap : null)
    || (mb.decisionGap && typeof mb.decisionGap === 'object' ? mb.decisionGap : null);
  const decisionGap = rawGap && (rawGap.myFirstBlade || rawGap.stuckAt || rawGap.rightBlade || rawGap.gapAnchor)
    ? {
        myFirstBlade: String(rawGap.myFirstBlade || '').trim(),
        stuckAt: String(rawGap.stuckAt || '').trim(),
        rightBlade: String(rawGap.rightBlade || '').trim(),
        gapAnchor: String(rawGap.gapAnchor || '').trim(),
      }
    : null;

  const verifyAction = String(ext.verifyAction || mb.verifyAction || '').trim();

  return {
    id: rec?.id || data?.meta?.id || '',
    subject,
    title: rec?.title || data?.meta?.title || '未命名错题',
    cardStatus,
    pathology,
    pathologyMeta: getPathologyMeta(pathology),
    difficulty,
    difficultyMeta: getDifficultyMeta(difficulty),
    leadModel,
    supportModels,
    wrongChain,
    rightChain,
    triggerSignals,
    relaySteps,
    // V2.0 物理专属字段
    freeConditions,
    interfaceCoupling,
    processSegments,
    noModelSubfamily,
    // V2.0 数学专属字段
    mathGrid,
    mathGridMeta,
    mathFaultDetail,
    expensiveQualifiers,
    conditionTrace,
    triggerEntry,
    decisionGap,
    verifyAction,
    generalizable: Boolean(ext.generalizable),
    isClassicMaster: Boolean(ext.isClassicMaster),
    sourceArchiveOnly: Boolean(rec?.sourceArchiveOnly || ext.sourceArchiveOnly),
    deepWorkbenchEnabled: Boolean(ext.deepWorkbenchEnabled),
    customVisual: ext.customVisual && typeof ext.customVisual === 'object' ? ext.customVisual : null,
    masterAnatomy: ext.masterAnatomy && typeof ext.masterAnatomy === 'object' ? ext.masterAnatomy : null,
    fiveStepAnatomy: ext.fiveStepAnatomy && typeof ext.fiveStepAnatomy === 'object' ? ext.fiveStepAnatomy : null,
    originalAnalysis: String(
      ext.originalAnalysis || rec?.originalAnalysis || data?.problem?.originalAnalysis || data?.calculation?.analysis || rec?.analysis || ''
    ).trim(),
    originalAnalysisImages: Array.isArray(ext.originalAnalysisImages) ? ext.originalAnalysisImages : [],
    stemImages: Array.isArray(ext.stemImages) ? ext.stemImages : [],
    sourceBankId: String(ext.sourceBankId || rec?.sourceBankId || '').trim(),
    pitfallExamples: Array.isArray(ext.pitfallExamples) ? ext.pitfallExamples : [],
    reviewTrack: ext.reviewTrack || 'retrieval_1_7_30',
    // 标题定位原书所需的出处与时间戳（兼容多种落库字段）
    source: String(rec?.source || data?.meta?.source || '').trim(),
    createdAt: Number(rec?.createdAt || data?.meta?.createdAt || rec?.updatedAt || 0),
    // 题干纯文本（自录题无出处时用于「题干前 12 字」兜底）
    stemText: String(
      (Array.isArray(data?.problem?.sentences) ? data.problem.sentences.map((s) => s?.text || '').join('') : '')
        || rec?.ocrText || rec?.stem || ''
    ).trim(),
  };
}

/**
 * 书名 → 简称 显式映射（覆盖常见教辅；未知书名走通用截断规则）。
 */
const BOOK_SHORT_NAMES = Object.freeze([
  [/高中物理经典名题精解精析/, '经典名题'],
  [/数心引力/, '新高掌'],
  [/陈焕文高考语文/, '陈焕文语文'],
]);

/**
 * 从书名原文提取「《书名简称》」：优先命中显式映射，否则去掉「（全本…页）」等尾注后
 * 截取到合理长度，绝不允许出现空占位。
 */
export function shortBookName(rawName = '') {
  const s = String(rawName || '').trim();
  if (!s) return '';
  for (const [re, short] of BOOK_SHORT_NAMES) {
    if (re.test(s)) return short;
  }
  const core = s
    .replace(/[（(](?:全本|第?[\d—–~-]+\s*页|[^)）]*页)[^)）]*[)）]\s*$/g, '')
    .replace(/[（(].*?[)）]/g, '')
    .replace(/·.*$/, '')
    .replace(/：.*$/, '')
    .trim();
  const cleaned = core.replace(/^《|》$/g, '').trim();
  if (!cleaned) return s.replace(/^《|》$/g, '').slice(0, 8);
  return cleaned.length > 12 ? cleaned.slice(0, 12) : cleaned;
}

/**
 * 从标题/source 中提取「题号」：支持 `[144]`、`[P4·第2题]`、`题100`、`第8题` 等形态。
 */
function extractQuestionKey(title = '', source = '') {
  const t = String(title || '');
  let m = t.match(/^\[\s*([^\]]+?)\s*\]/);
  if (m) {
    const inner = m[1].trim();
    // 数学书形态 [P4·第2题]：优先取「第2题」
    const q = inner.match(/(?:第|题)\s*(\d+)\s*题/);
    if (q) return `第${q[1]}题`;
    const pure = inner.match(/^(\d+(?::\d+)?)$/);
    if (pure) return `第${pure[1]}题`;
    // 例3 / 变式2 之类
    const ex = inner.match(/(例|变式|第)\s*(\d+)/);
    if (ex) return `${ex[1]}${ex[2]}`;
    return inner;
  }
  const s = String(source || '');
  const qm = s.match(/(?:第|题)\s*(\d+(?::\d+)?)\s*题/);
  if (qm) return `第${qm[1]}题`;
  const em = t.match(/^(?:第\s*)?(\d+)\s*[.、．)）]/);
  if (em) return `第${em[1]}题`;
  return '';
}

/**
 * 从 source 中提取「页码」：支持 `第136页`、`P4`、`第4页`，绝不产出 Pundefined。
 */
function extractPageKey(source = '') {
  const s = String(source || '');
  const m = s.match(/(?:第\s*)(\d+)\s*页/) || s.match(/\bP\s*(\d+)/i) || s.match(/(?:页\s*)(\d+)/);
  return m ? `P${m[1]}` : '';
}

/**
 * 从 source 中提取「书名原文」：形如 `高中物理经典名题精解精析 · 第136页 题100`。
 */
function extractBookName(source = '') {
  const s = String(source || '');
  const m = s.match(/^《([^》]+)》/) || s.match(/^([^·—–|｜]+?)(?:\s*[·—–|｜]\s*(?:第\s*\d+\s*页|P\d+|题\d+|\d+))/);
  if (m) return m[1].replace(/^《|》$/g, '').trim();
  // 无页码分隔时，尽量截断到「第X页 / P\d / 题Y」之前
  const cut = s.split(/\s*(?:第\s*\d+\s*页|P\d+|\b题\s*\d+)/)[0].trim();
  return cut.replace(/^《|》$/g, '').replace(/[·—–|｜:：]\s*$/, '').trim();
}

/**
 * 判断 source 是否指向「书本题」：命中已知教辅书名，或明确含页码（第X页 / P\d）。
 * 「2026深圳冲刺卷」这类试卷出处不含页码、不命中教辅映射，应归为自录来源。
 */
function isBookSource(source = '') {
  const s = String(source || '');
  if (/第\s*\d+\s*页|\bP\s*\d+/i.test(s)) return true;
  for (const [re] of BOOK_SHORT_NAMES) {
    if (re.test(s)) return true;
  }
  return false;
}

/**
 * 统一错题标题格式化（前端运行时完成，不落库、不触碰 full_md_books.json 原图）：
 * - 书本题：`《书名简称》 P页码 · 第X题`（缺页码优雅降级为 `《书名简称》 · 第X题`）；
 * - 自录题：有出处 → `出处 · 第X题`；无出处 → `自录 · MM月DD日 · 题干前12字`。
 * 绝不允许出现 `Pundefined` / 空占位符。
 */
export function formatMistakeTitle(rec) {
  const card = normalizeMistakeCard(rec);
  const title = card.title || '';
  const source = card.source || '';
  const bookName = extractBookName(source);
  const pageKey = extractPageKey(source);
  const qKey = extractQuestionKey(title, source);

  // 书本题：source 命中教辅或含页码
  if (isBookSource(source) && bookName) {
    const short = shortBookName(bookName);
    const parts = [`《${short}》`];
    if (pageKey) parts.push(pageKey);
    if (qKey) parts.push(qKey);
    return parts.join(' · ');
  }

  // 自录题：优先「出处 · 第X题」（出处本身已含题号时不再重复追加）
  if (source) {
    const cleanSrc = source.replace(/^(?:出处|来源)\s*[:：]\s*/, '').trim();
    const alreadyHasQ = /(?:第|题)\s*\d+(?:\s*题|$)/.test(cleanSrc);
    const qFromTitle = extractQuestionKey(title, '');
    const parts = [cleanSrc];
    if (!alreadyHasQ && qFromTitle) parts.push(qFromTitle);
    return parts.join(' · ');
  }

  // 纯自录：无出处无页码 → 「自录 · MM月DD日 · 题干前12字」
  const stemText = card.stemText || '';
  const brief = stemText ? stemText.slice(0, 12) : title.slice(0, 12);
  const dayPart = card.createdAt
    ? `自录 · ${String(new Date(card.createdAt).getMonth() + 1).padStart(2, '0')}月${String(new Date(card.createdAt).getDate()).padStart(2, '0')}日`
    : '自录';
  return brief ? `${dayPart} · ${brief}` : dayPart;
}

/**
 * 纯函数：生成更新后的错题记录（修改主/配角模型、病灶、双链、触发词、通用性自检或状态）。
 * 严禁包含“粗心/马虎”。
 */
export function applyMistakeCardPatch(rec, patch = {}, now = Date.now()) {
  if (!rec || typeof rec !== 'object') throw new Error('无效的错题记录');
  const cur = normalizeMistakeCard(rec);
  const nextLead = patch.leadModel !== undefined ? String(patch.leadModel || '').trim() : cur.leadModel;
  const nextSupports = patch.supportModels !== undefined
    ? cleanArr(patch.supportModels).filter((m) => m && m !== nextLead)
    : cur.supportModels.filter((m) => m && m !== nextLead);
  const nextWrong = patch.wrongChain !== undefined ? String(patch.wrongChain || '').trim() : cur.wrongChain;
  const nextRight = patch.rightChain !== undefined ? String(patch.rightChain || '').trim() : cur.rightChain;
  const nextSignals = patch.triggerSignals !== undefined ? cleanArr(patch.triggerSignals) : cur.triggerSignals;
  const nextSteps = patch.relaySteps !== undefined
    ? (Array.isArray(patch.relaySteps)
      ? patch.relaySteps.map((s) => String(s || '').trim()).filter(Boolean)
      : String(patch.relaySteps || '').split(/\n+/).map((s) => s.trim()).filter(Boolean))
    : cur.relaySteps;
  const nextPathology = patch.pathology !== undefined && PATHOLOGY_CODES.includes(patch.pathology)
    ? patch.pathology
    : cur.pathology;
  const nextStatus = patch.cardStatus !== undefined && ['inbox', 'active', 'mastered'].includes(patch.cardStatus)
    ? patch.cardStatus
    : cur.cardStatus;
  const nextDifficulty = patch.difficulty !== undefined
    ? Math.max(1, Math.min(5, Math.round(Number(patch.difficulty) || cur.difficulty)))
    : cur.difficulty;
  const nextGeneralizable = patch.generalizable !== undefined ? Boolean(patch.generalizable) : cur.generalizable;
  const nextIsClassicMaster = patch.isClassicMaster !== undefined ? Boolean(patch.isClassicMaster) : cur.isClassicMaster;
  const nextDeepWorkbenchEnabled = patch.deepWorkbenchEnabled !== undefined ? Boolean(patch.deepWorkbenchEnabled) : cur.deepWorkbenchEnabled;
  const nextCustomVisual = patch.customVisual !== undefined ? patch.customVisual : cur.customVisual;
  const nextMasterAnatomy = patch.masterAnatomy !== undefined ? patch.masterAnatomy : cur.masterAnatomy;
  const nextFiveStepAnatomy = patch.fiveStepAnatomy !== undefined ? patch.fiveStepAnatomy : cur.fiveStepAnatomy;
  const nextOriginalAnalysis = patch.originalAnalysis !== undefined ? String(patch.originalAnalysis || '').trim() : cur.originalAnalysis;
  const nextOriginalAnalysisImages = patch.originalAnalysisImages !== undefined
    ? (Array.isArray(patch.originalAnalysisImages) ? patch.originalAnalysisImages : [])
    : cur.originalAnalysisImages;
  const nextStemImages = patch.stemImages !== undefined
    ? (Array.isArray(patch.stemImages) ? patch.stemImages : [])
    : cur.stemImages;
  const nextSourceBankId = patch.sourceBankId !== undefined ? String(patch.sourceBankId || '').trim() : cur.sourceBankId;

  // V2.0 物理专属工程字段补丁
  const nextFreeConditions = patch.freeConditions !== undefined ? cleanArr(patch.freeConditions) : cur.freeConditions;
  const nextInterfaceCoupling = patch.interfaceCoupling !== undefined ? String(patch.interfaceCoupling || '').trim() : cur.interfaceCoupling;
  const nextNoModelSubfamily = patch.noModelSubfamily !== undefined ? String(patch.noModelSubfamily || '').trim() : cur.noModelSubfamily;
  const nextProcessSegments = patch.processSegments !== undefined
    ? (Array.isArray(patch.processSegments)
      ? patch.processSegments
          .filter((s) => s && typeof s === 'object')
          .map((s) => ({
            eventTrigger: String(s.eventTrigger || '').trim(),
            askedTarget: String(s.askedTarget || '').trim(),
            singleLaw: String(s.singleLaw || '').trim(),
          }))
          .filter((s) => s.eventTrigger || s.askedTarget || s.singleLaw)
      : [])
    : cur.processSegments;

  // V2.0 数学专属工程字段补丁
  const validGridKeys = MATH_FIVE_GRIDS.map((g) => g.key);
  const nextMathGrid = patch.mathGrid !== undefined
    ? (validGridKeys.includes(String(patch.mathGrid || '').trim()) ? String(patch.mathGrid).trim() : '')
    : cur.mathGrid;
  const nextMathFaultDetail = patch.mathFaultDetail !== undefined ? String(patch.mathFaultDetail || '').trim() : cur.mathFaultDetail;
  const nextExpensiveQualifiers = patch.expensiveQualifiers !== undefined ? cleanArr(patch.expensiveQualifiers) : cur.expensiveQualifiers;
  const nextConditionTrace = patch.conditionTrace !== undefined
    ? (Array.isArray(patch.conditionTrace)
      ? patch.conditionTrace
          .filter((c) => c && typeof c === 'object')
          .map((c) => ({
            condition: String(c.condition || c.cue || '').trim(),
            translation: String(c.translation || '').trim(),
            unused: Boolean(c.unused),
          }))
          .filter((c) => c.condition || c.translation)
      : [])
    : cur.conditionTrace;
  const nextTriggerEntry = patch.triggerEntry !== undefined
    ? (patch.triggerEntry && typeof patch.triggerEntry === 'object' && (patch.triggerEntry.see || patch.triggerEntry.firstMove || patch.triggerEntry.failSignal)
      ? {
          see: String(patch.triggerEntry.see || '').trim(),
          firstMove: String(patch.triggerEntry.firstMove || '').trim(),
          cost: String(patch.triggerEntry.cost || '').trim(),
          failSignal: String(patch.triggerEntry.failSignal || '').trim(),
        }
      : null)
    : cur.triggerEntry;
  const nextDecisionGap = patch.decisionGap !== undefined
    ? (patch.decisionGap && typeof patch.decisionGap === 'object' && (patch.decisionGap.myFirstBlade || patch.decisionGap.stuckAt || patch.decisionGap.rightBlade || patch.decisionGap.gapAnchor)
      ? {
          myFirstBlade: String(patch.decisionGap.myFirstBlade || '').trim(),
          stuckAt: String(patch.decisionGap.stuckAt || '').trim(),
          rightBlade: String(patch.decisionGap.rightBlade || '').trim(),
          gapAnchor: String(patch.decisionGap.gapAnchor || '').trim(),
        }
      : null)
    : cur.decisionGap;
  const nextVerifyAction = patch.verifyAction !== undefined ? String(patch.verifyAction || '').trim() : cur.verifyAction;

  for (const txt of [
    nextWrong,
    nextRight,
    nextMathFaultDetail,
    nextDecisionGap?.myFirstBlade || '',
    nextDecisionGap?.stuckAt || '',
    ...nextSignals,
  ]) {
    if (containsBannedFaultWord(txt)) {
      throw new Error('全站禁用“粗心 / 马虎”，请填写具体触发条件或失误环节');
    }
  }

  const mistakeCardExt = {
    cardStatus: nextStatus,
    pathology: nextPathology,
    leadModel: nextLead,
    supportModels: nextSupports,
    wrongChain: nextWrong,
    rightChain: nextRight,
    triggerSignals: nextSignals,
    relaySteps: nextSteps,
    pitfallExamples: cur.pitfallExamples,
    reviewTrack: cur.reviewTrack,
    generalizable: nextGeneralizable,
    isClassicMaster: nextIsClassicMaster,
    // V2.0 物理工程字段
    ...(nextFreeConditions.length ? { freeConditions: nextFreeConditions } : {}),
    ...(nextInterfaceCoupling ? { interfaceCoupling: nextInterfaceCoupling } : {}),
    ...(nextProcessSegments.length ? { processSegments: nextProcessSegments } : {}),
    ...(nextNoModelSubfamily ? { noModelSubfamily: nextNoModelSubfamily } : {}),
    // V2.0 数学工程字段
    ...(nextMathGrid ? { mathGrid: nextMathGrid } : {}),
    ...(nextMathFaultDetail ? { mathFaultDetail: nextMathFaultDetail } : {}),
    ...(nextExpensiveQualifiers.length ? { expensiveQualifiers: nextExpensiveQualifiers } : {}),
    ...(nextConditionTrace.length ? { conditionTrace: nextConditionTrace } : {}),
    ...(nextTriggerEntry ? { triggerEntry: nextTriggerEntry } : {}),
    ...(nextDecisionGap ? { decisionGap: nextDecisionGap } : {}),
    ...(nextVerifyAction ? { verifyAction: nextVerifyAction } : {}),
    ...(nextDeepWorkbenchEnabled ? { deepWorkbenchEnabled: true } : {}),
    ...(nextCustomVisual ? { customVisual: nextCustomVisual } : {}),
    ...(nextMasterAnatomy ? { masterAnatomy: nextMasterAnatomy } : {}),
    ...(nextFiveStepAnatomy ? { fiveStepAnatomy: nextFiveStepAnatomy } : {}),
    ...(nextOriginalAnalysis ? { originalAnalysis: nextOriginalAnalysis } : {}),
    ...(nextOriginalAnalysisImages.length ? { originalAnalysisImages: nextOriginalAnalysisImages } : {}),
    ...(nextStemImages.length ? { stemImages: nextStemImages } : {}),
    ...(nextSourceBankId ? { sourceBankId: nextSourceBankId } : {}),
    difficulty: nextDifficulty,
  };

  const nextData = rec.data ? { ...rec.data } : {};
  nextData.mistakeCardExt = mistakeCardExt;
  if (nextOriginalAnalysis) {
    nextData.problem = { ...(nextData.problem || {}), originalAnalysis: nextOriginalAnalysis };
    if (nextData.calculation && typeof nextData.calculation === 'object') {
      nextData.calculation = { ...nextData.calculation, analysis: nextOriginalAnalysis };
    }
  }
  if (nextData.fingerprint && typeof nextData.fingerprint === 'object') {
    nextData.fingerprint = {
      ...nextData.fingerprint,
      leadModel: nextLead,
      supportModels: nextSupports,
      triggerSignals: nextSignals,
      difficulty: nextDifficulty,
    };
  }
  if (nextData.meta && typeof nextData.meta === 'object') {
    nextData.meta = {
      ...nextData.meta,
      modules: nextLead ? [nextLead, ...nextSupports] : nextSupports,
    };
  }

  return {
    ...rec,
    mistakeCardExt,
    data: nextData,
    updatedAt: now,
  };
}

/**
 * 构建「主配角分层索引」（纯函数）：
 * - 只统计前台题（isReserve !== true）；
 * - 主角完整卡（leadCards）占该模型水位；
 * - 配角自动关联索引（supportRefs）挂在对应模型名下，**绝不重复占活性水位**；
 * - 修改某题的 `supportModels` 后重新调用即实时联动。
 */
export function buildModelIndex(problems, { subject = 'all', status = 'active' } = {}) {
  const foreground = (Array.isArray(problems) ? problems : []).filter(
    (p) => p && p.isReserve !== true && p.sourceArchiveOnly !== true && p.mistakeCardExt?.sourceArchiveOnly !== true
  );

  // 严格按 problemId 去重（同源书本题唯一标识）：防止同一道题被重复写入导致
  // 列表渲染条数、左侧模型树计数与「攻克中水位」出现偏差。
  const seenIds = new Set();
  const deduped = [];
  for (const rec of foreground) {
    const card = normalizeMistakeCard(rec);
    const key = card.id || rec?.id || '';
    if (!key || seenIds.has(key)) continue;
    seenIds.add(key);
    deduped.push({ rec, card });
  }

  const allCards = deduped;

  const subjFiltered = subject === 'all'
    ? allCards
    : allCards.filter((x) => x.card.subject === subject);

  const statusCounts = { inbox: 0, active: 0, mastered: 0 };
  for (const x of subjFiltered) {
    if (statusCounts[x.card.cardStatus] !== undefined) statusCounts[x.card.cardStatus] += 1;
  }

  const visible = status === 'all'
    ? subjFiltered
    : subjFiltered.filter((x) => x.card.cardStatus === status);

  /** @type {Map<string, {leadCards: Array, supportRefs: Array}>} */
  const byModel = new Map();
  const ensure = (modelName) => {
    const k = String(modelName || '').trim() || '未归类模型';
    if (!byModel.has(k)) byModel.set(k, { model: k, leadCards: [], supportRefs: [] });
    return byModel.get(k);
  };

  for (const item of visible) {
    ensure(item.card.leadModel).leadCards.push(item);
    for (const sup of item.card.supportModels) {
      if (!sup || sup === item.card.leadModel) continue;
      ensure(sup).supportRefs.push({
        id: item.card.id,
        title: item.card.title,
        ownerLeadModel: item.card.leadModel,
        supportModel: sup,
        difficulty: item.card.difficulty,
        difficultyMeta: item.card.difficultyMeta,
        pathologyMeta: item.card.pathologyMeta,
        cardStatus: item.card.cardStatus,
        rec: item.rec,
      });
    }
  }

  // 构建标准模型树（按封闭词典专题分组 + 兜底未归类）
  const subjectsToBuild = subject === 'all' ? ['physics', 'math'] : [subject];
  const tree = [];
  const listedModels = new Set();

  for (const sk of subjectsToBuild) {
    const dict = getSubjectDictionary(sk);
    if (!dict?.topics) continue;
    for (const topic of dict.topics) {
      const nodes = [];
      for (const m of topic.leadModels) {
        listedModels.add(m);
        const bucket = byModel.get(m);
        nodes.push({
          model: m,
          subject: sk,
          topicName: topic.name,
          isSupportOnly: false,
          leadCount: bucket ? bucket.leadCards.length : 0,
          supportCount: bucket ? bucket.supportRefs.length : 0,
        });
      }
      tree.push({ subject: sk, topicId: topic.id, topicName: topic.name, nodes });
    }
    // 独立的配角接口节点（不在主角列表中、但被某题挂为配角接口）
    const extraSupports = [];
    for (const sm of dict.supportModels || []) {
      if (listedModels.has(sm)) continue;
      listedModels.add(sm);
      const bucket = byModel.get(sm);
      extraSupports.push({
        model: sm,
        subject: sk,
        topicName: `${dict.label} · 配角接口`,
        isSupportOnly: true,
        leadCount: bucket ? bucket.leadCards.length : 0,
        supportCount: bucket ? bucket.supportRefs.length : 0,
      });
    }
    if (extraSupports.length) {
      tree.push({
        subject: sk,
        topicId: `${sk}_supports`,
        topicName: `${dict.label} · 通用配角接口`,
        nodes: extraSupports,
      });
    }
  }

  // 历史未在封闭词典中的老标签兜底展示，避免静默消失
  const uncategorized = [];
  for (const [m, bucket] of byModel.entries()) {
    if (listedModels.has(m)) continue;
    uncategorized.push({
      model: m,
      subject: 'other',
      topicName: '其他 / 待标准归类',
      isSupportOnly: false,
      leadCount: bucket.leadCards.length,
      supportCount: bucket.supportRefs.length,
    });
  }
  if (uncategorized.length) {
    tree.push({ subject: 'other', topicId: 'other', topicName: '其他 / 待归类', nodes: uncategorized });
  }

  return {
    statusCounts,
    activeWatermark: statusCounts.active, // 严格只计主角完整卡，不重复算配角索引
    visibleLeadCards: visible,
    byModel,
    tree,
  };
}

/** 四格决策卡的盲测格键，顺序与 01~04 展示一致。 */
export const BLIND_CELL_KEYS = Object.freeze(['model', 'pathology', 'chains', 'triggers']);

function normalizeBlindCells(value) {
  if (value === true) return new Set(BLIND_CELL_KEYS);
  if (value === false || value == null) return new Set();
  if (value instanceof Set) return new Set(BLIND_CELL_KEYS.filter((k) => value.has(k)));
  if (Array.isArray(value)) return new Set(BLIND_CELL_KEYS.filter((k) => value.includes(k)));
  if (typeof value === 'object') return new Set(BLIND_CELL_KEYS.filter((k) => value[k] === true));
  return new Set();
}

/**
 * 逐行遮罩接力 + 四格独立盲测状态机（纯函数）：
 * - mode: 'create'（建档态全不遮）| 'browse'（查库态四格不遮、步骤默认全遮）| 'blind'（盲测自查四格全遮）
 * - blindCards 可显式传入需遮盖的格键集合，支持逐格揭晓/重新遮盖
 * - blindCard / setBlindCard 为旧调用方保留的兼容入口
 */
export function createRelayMaskState(steps = [], { mode = 'browse', blindCards } = {}) {
  const list = Array.isArray(steps) ? steps.filter(Boolean) : [];
  let revealedCount = mode === 'create' ? list.length : 0;
  let blindCells = normalizeBlindCells(blindCards !== undefined ? blindCards : mode === 'blind');

  const maskedCount = () => BLIND_CELL_KEYS.reduce((n, key) => n + (blindCells.has(key) ? 1 : 0), 0);
  const maskAllCells = () => { blindCells = new Set(BLIND_CELL_KEYS); return maskedCount(); };
  const revealAllCells = () => { blindCells.clear(); return maskedCount(); };

  return {
    total: list.length,
    get revealedCount() { return revealedCount; },
    get blindCard() { return maskedCount() > 0; },
    get allRevealed() { return revealedCount >= list.length; },
    get blindCellKeys() { return BLIND_CELL_KEYS.filter((key) => blindCells.has(key)); },
    get revealedCellKeys() { return BLIND_CELL_KEYS.filter((key) => !blindCells.has(key)); },
    get maskedCellCount() { return maskedCount(); },
    get revealedCellCount() { return BLIND_CELL_KEYS.length - maskedCount(); },
    get allCellsMasked() { return maskedCount() === BLIND_CELL_KEYS.length; },
    get allCellsRevealed() { return maskedCount() === 0; },
    isCellBlind(key) { return blindCells.has(key); },
    isCellRevealed(key) { return !blindCells.has(key); },
    revealCell(key) {
      blindCells.delete(key);
      return !blindCells.has(key);
    },
    maskCell(key) {
      if (BLIND_CELL_KEYS.includes(key)) blindCells.add(key);
      return blindCells.has(key);
    },
    revealAllCells,
    maskAllCells,
    revealNext() {
      if (revealedCount < list.length) revealedCount += 1;
      return revealedCount;
    },
    revealAll() {
      revealedCount = list.length;
      return revealedCount;
    },
    resetSteps() {
      revealedCount = 0;
      return revealedCount;
    },
    setBlindCard(flag) {
      if (flag) maskAllCells();
      else revealAllCells();
      return maskedCount() > 0;
    },
    isStepVisible(idx) {
      return idx < revealedCount;
    },
  };
}

/**
 * 自动汇总《个人高频触发词总表》（纯函数）：
 * 从全部前景非储备错题的 `triggerSignals` + `rightChain` 聚合去重并按出现频次降序。
 */
export function buildTriggerSignalsTable(problems, { subject = 'all' } = {}) {
  const foreground = (Array.isArray(problems) ? problems : []).filter((p) => p && p.isReserve !== true);
  /** @type {Map<string, {signal: string, firstMove: string, leadModels: Set<string>, problemIds: string[], count: number, subjects: Set<string>}>} */
  const map = new Map();

  for (const rec of foreground) {
    const card = normalizeMistakeCard(rec);
    if (subject !== 'all' && card.subject !== subject) continue;
    for (const rawSig of card.triggerSignals) {
      const sig = String(rawSig || '').trim();
      if (!sig) continue;
      if (!map.has(sig)) {
        map.set(sig, {
          signal: sig,
          firstMove: card.rightChain || '',
          leadModels: new Set(),
          problemIds: [],
          count: 0,
          subjects: new Set(),
        });
      }
      const row = map.get(sig);
      row.count += 1;
      row.subjects.add(card.subject);
      if (card.leadModel) row.leadModels.add(card.leadModel);
      if (card.id && !row.problemIds.includes(card.id)) row.problemIds.push(card.id);
      if (card.rightChain && !row.firstMove) {
        row.firstMove = card.rightChain;
      }
    }
  }

  return [...map.values()]
    .map((r) => ({
      signal: r.signal,
      firstMove: r.firstMove,
      leadModels: [...r.leadModels],
      problemIds: r.problemIds,
      count: r.count,
      subjects: [...r.subjects],
    }))
    .sort((a, b) => b.count - a.count || a.signal.localeCompare(b.signal, 'zh-CN'));
}

/**
 * 构建《个人高频触发词总表》A4 打印 HTML（考前双栏速查纸，支持隐藏右栏自测版）。
 */
export function buildTriggerTablePrintHtml(rows, { hideRight = false, title = '思彦自学 · 个人高频触发词总表' } = {}) {
  const today = new Date().toLocaleDateString('zh-CN');
  const trs = (Array.isArray(rows) ? rows : [])
    .map(
      (r, idx) => `
      <tr>
        <td class="pr-trig-col-l">
          <span class="pr-no-badge">${idx + 1}</span>
          <strong class="pr-trig-word">${escapeHTML(r.signal)}</strong>
          <div class="pr-trig-meta">${r.leadModels.map((m) => `<span class="pr-tag">${escapeHTML(m)}</span>`).join('')} <span class="pr-trig-freq">×${r.count}</span></div>
        </td>
        <td class="pr-trig-col-r">
          ${
            hideRight
              ? '<div class="pr-blank-cell">考前自测：写出条件反射第一刀</div>'
              : `<div class="pr-trig-move">${renderRichText(r.firstMove)}</div>`
          }
        </td>
      </tr>`
    )
    .join('');

  return `
    <div class="a4-sheet">
      <div class="pr-doc">
        <header class="pr-header">
          <h1>${escapeHTML(title)}</h1>
          <div class="pr-header-meta">
            <span>共 ${rows.length} 条高频触发词</span>
            <span>${hideRight ? '遮右栏·考前默写版' : '双栏对照·考前速查版'}</span>
            <span>日期：${today}</span>
          </div>
        </header>
        <table class="pr-table pr-trig-table">
          <thead>
            <tr>
              <th class="pr-trig-col-l">题干伪装触发词（左列 · 看到立刻警觉）</th>
              <th class="pr-trig-col-r">${hideRight ? '条件反射第一刀（默写留白）' : '条件反射第一刀（右列 · 正确切入动作）'}</th>
            </tr>
          </thead>
          <tbody>
            ${trs || '<tr><td colspan="2" style="text-align:center;color:#8D948F;">暂无触发词记录</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
}
