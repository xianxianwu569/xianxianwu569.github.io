/**
 * 全局「极速录入」三向分流数据引擎（Task 1B）
 *
 * 1. 概念速记（0 AI 极速）：仅写 cards（不存原题），关联封闭词典模型标签，记入统一总账。
 * 2. 动作与计算失误（0 AI 极速）：1 键计次写入 actionLogs，静默记入统一总账。
 * 3. 复杂拆装错题：支持截图/文本快速建档或 AI 阅卷初诊预填，生成带 `mistakeCardExt` 的前景错题卡。
 *
 * 【红线】
 * - 严禁出现“粗心/马虎”自由文本；
 * - 强制使用 `taxonomy-dictionary.js` 封闭词典枚举；
 * - 前台正式记录恒为 `isReserve: false`；复习字段严格走 `enrollToFourRoundReview()` 原生口径。
 */
import { db } from './db.js';
import { uid } from './dom.js';
import { defaultDomainForSubject, normalizeProblem } from './schema.js';
import { enrollToFourRoundReview } from './review-enroll.js';
import { startOfDay, DAY } from './review.js';
import {
  PATHOLOGY_CODES,
  getSubjectDictionary,
  normalizeSubjectKey,
} from './taxonomy-dictionary.js';
import { containsBannedFaultWord, recordActionMistake } from './bank-usage.js';

export const CARD_STATUSES = Object.freeze(['inbox', 'active', 'mastered']);

function cleanList(val) {
  if (Array.isArray(val)) return [...new Set(val.map((s) => String(s || '').trim()).filter(Boolean))];
  return [...new Set(String(val || '').split(/\n|；|;|、|,|，/).map((s) => s.trim()).filter(Boolean))];
}

function assertNoBannedWords(...texts) {
  for (const t of texts) {
    if (containsBannedFaultWord(t)) {
      throw new Error('全站禁用“粗心 / 马虎”等模糊归因，请定位到具体病灶或触发条件');
    }
  }
}

/**
 * 通道 1：概念速记（0 AI 极速，不存原题）
 */
export async function saveQuickConceptCard(
  { subject = 'physics', model = '', question = '', answer = '' } = {},
  { dbRef = db, now = Date.now() } = {}
) {
  const q = String(question || '').trim();
  const a = String(answer || '').trim();
  const subj = normalizeSubjectKey(subject) || 'physics';
  const mdl = String(model || '').trim();

  if (!q) throw new Error('请填写概念闪卡的「1 句问」');
  if (!a) throw new Error('请填写概念闪卡的「1 句答」');
  assertNoBannedWords(q, a, mdl);

  const id = uid('qca');
  const base = enrollToFourRoundReview(
    {
      id,
      problemId: '',
      subject: subj,
      category: '原理与公式',
      topic: mdl || (subj === 'math' ? '数学概念' : '物理概念'),
      leadModel: mdl,
      model: mdl,
      q,
      a,
      pathology: 'A_knowledge',
      quickCapture: true,
      reviewTrack: 'memory_1_3_7_15',
      mastered: false,
      superseded: false,
      isReserve: false,
      nextDue: startOfDay(now) + DAY,
      createdAt: now,
      updatedAt: now,
    },
    now
  );

  await dbRef.put('cards', base);
  return base;
}

/**
 * 通道 2：动作与计算失误（0 AI 极速 1 键计次）
 */
export function saveQuickActionMistake(
  { subject = 'physics', model = '', action = '', pathology = 'C_execution', note = '' } = {},
  now = Date.now()
) {
  assertNoBannedWords(model, action, note);
  const pCode = pathology === 'P4_calc' ? 'P4_calc' : 'C_execution';
  return recordActionMistake({ subject, model, action, pathology: pCode, note }, now);
}

/**
 * 通道 3：复杂拆装错题（含四格决策卡扩展字段 `mistakeCardExt`）
 */
export async function saveQuickMistakeCard(
  {
    subject = 'physics',
    title = '',
    stem = '',
    leadModel = '',
    supportModels = [],
    pathology = 'B_retrieval',
    difficulty = 3,
    wrongChain = '',
    rightChain = '',
    triggerSignals = [],
    relaySteps = [],
    cardStatus = 'active',
    isClassicMaster = false,
    archiveOnly = false,
    source = '',
    sourceBankId = '',
    originalAnalysis = '',
    originalAnalysisImages = [],
    stemImages = [],
    imageBlob = null,
    imageName = '',
    answerImageBlob = null,
    answerImageName = '',
  } = {},
  { dbRef = db, now = Date.now() } = {}
) {
  const subj = normalizeSubjectKey(subject) || 'physics';
  const cleanTitle = String(title || '').trim();
  const cleanStem = String(stem || '').trim();
  const cleanLead = String(leadModel || '').trim();
  const cleanWrong = String(wrongChain || '').trim();
  const cleanRight = String(rightChain || '').trim();
  const cleanOriginalAnalysis = String(originalAnalysis || '').trim();
  const cleanSignals = cleanList(triggerSignals);
  const cleanSteps = Array.isArray(relaySteps)
    ? relaySteps.map((s) => String(s || '').trim()).filter(Boolean)
    : String(relaySteps || '').split(/\n+/).map((s) => s.trim()).filter(Boolean);
  const cleanSupports = cleanList(supportModels).filter((m) => m && m !== cleanLead);

  if (!cleanTitle && !cleanStem && !imageBlob) {
    throw new Error('请至少填写题目标题/题干，或粘贴原题截图');
  }
  assertNoBannedWords(cleanTitle, cleanWrong, cleanRight, ...cleanSignals);

  const pCode = PATHOLOGY_CODES.includes(pathology) ? pathology : 'B_retrieval';
  const diff = Number.isFinite(Number(difficulty)) ? Math.max(1, Math.min(5, Math.round(Number(difficulty)))) : 3;
  const status = CARD_STATUSES.includes(cardStatus) ? cardStatus : (cleanWrong && cleanRight ? 'active' : 'inbox');

  const probId = uid('prob');
  const displayTitle = cleanTitle || (cleanLead ? `${cleanLead} · 错题卡片` : cleanStem.slice(0, 26) || '极速录入错题');

  let files = [];
  let origImgId = '';
  if (imageBlob) {
    origImgId = uid('img');
    const fName = imageName || `capture-${now}.jpg`;
    await dbRef.put('images', {
      id: origImgId,
      problemId: probId,
      role: 'stem',
      name: fName,
      size: imageBlob.size || 0,
      blob: imageBlob,
      createdAt: now,
      updatedAt: now,
    });
    files = [{ id: origImgId, name: fName, size: imageBlob.size || 0 }];
  }

  const normalizedAnsImages = (Array.isArray(originalAnalysisImages) ? originalAnalysisImages : [])
    .filter(Boolean)
    .map((im) => (typeof im === 'string' ? { src: im, name: '原书解析图' } : { src: im.src || '', imgId: im.imgId || im.id || '', name: im.name || '原始答案图' }))
    .filter((im) => im.src || im.imgId);

  if (answerImageBlob) {
    const ansImgId = uid('img');
    const ansName = answerImageName || `answer-${now}.jpg`;
    await dbRef.put('images', {
      id: ansImgId,
      problemId: probId,
      role: 'answer',
      name: ansName,
      size: answerImageBlob.size || 0,
      blob: answerImageBlob,
      createdAt: now,
      updatedAt: now,
    });
    normalizedAnsImages.push({ imgId: ansImgId, name: ansName });
  }

  const normalizedStemImages = (Array.isArray(stemImages) ? stemImages : [])
    .filter(Boolean)
    .map((im) => (typeof im === 'string' ? { src: im, name: '题干原图' } : { src: im.src || '', name: im.name || '题干原图' }))
    .filter((im) => im.src);

  const sentences = (cleanStem || displayTitle)
    .split(/\n+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t, i) => ({ id: `S${i + 1}`, text: t }));

  const mistakeCardExt = {
    cardStatus: archiveOnly ? 'archive' : status,
    pathology: pCode,
    leadModel: cleanLead,
    supportModels: cleanSupports,
    wrongChain: cleanWrong,
    rightChain: cleanRight,
    triggerSignals: cleanSignals,
    relaySteps: cleanSteps.length ? cleanSteps : (cleanRight ? [cleanRight] : []),
    pitfallExamples: [],
    reviewTrack: archiveOnly ? 'none' : 'retrieval_1_7_30',
    generalizable: false,
    isClassicMaster: Boolean(isClassicMaster),
    ...(archiveOnly ? { sourceArchiveOnly: true } : {}),
    difficulty: diff,
    ...(cleanOriginalAnalysis ? { originalAnalysis: cleanOriginalAnalysis } : {}),
    ...(normalizedAnsImages.length ? { originalAnalysisImages: normalizedAnsImages } : {}),
    ...(normalizedStemImages.length ? { stemImages: normalizedStemImages } : {}),
    ...(String(sourceBankId || '').trim() ? { sourceBankId: String(sourceBankId).trim() } : {}),
  };

  const dict = getSubjectDictionary(subj);
  let topicDomain = '';
  if (dict?.topics && cleanLead) {
    const hitTopic = dict.topics.find((t) => t.leadModels.includes(cleanLead));
    if (hitTopic) topicDomain = hitTopic.name;
  }

  const rawProb = {
    meta: {
      id: probId,
      subject: subj,
      type: 'calculation',
      domain: defaultDomainForSubject(subj),
      title: displayTitle,
      source: String(source || '').trim() || '极速录入',
      modules: cleanLead ? [cleanLead, ...cleanSupports] : (cleanSupports.length ? cleanSupports : ['综合']),
      createdAt: now,
    },
    problem: {
      sentences,
      subQuestions: [],
      ocrText: cleanStem,
      ...(cleanOriginalAnalysis ? { originalAnalysis: cleanOriginalAnalysis } : {}),
      ...(origImgId ? { originalImage: origImgId } : {}),
    },
    calculation: {
      modelMap: cleanLead ? { main: cleanLead, supporting: cleanSupports } : undefined,
      ...(cleanOriginalAnalysis ? { analysis: cleanOriginalAnalysis } : {}),
      derivation: {
        steps: mistakeCardExt.relaySteps.map((st, idx) => ({
          title: `关键步 ${idx + 1}`,
          skeleton: st,
        })),
      },
      pitfallSummary: cleanWrong ? [cleanWrong] : [],
    },
    fingerprint: {
      subject: subj,
      topicDomain,
      leadModel: cleanLead,
      supportModels: cleanSupports,
      tools: [],
      pitfalls: cleanWrong ? [cleanWrong] : [],
      triggerSignals: cleanSignals,
      knowledgePoints: [],
      difficulty: diff,
      skeleton: cleanRight || '',
    },
    mistakeCardExt,
  };

  const norm = normalizeProblem(rawProb);
  const finalData = norm.ok
    ? { ...norm.data, fingerprint: rawProb.fingerprint, mistakeCardExt }
    : rawProb;

  const saved = await dbRef.saveProblem(finalData, {
    isReserve: false,
    files,
    ocrText: cleanStem,
  });

  // 同时挂在顶层记录，方便列表直接索引与读取
  const enriched = {
    ...saved,
    ...(archiveOnly ? { sourceArchiveOnly: true } : {}),
    mistakeCardExt,
    updatedAt: now,
  };
  await dbRef.put('problems', enriched);

  // 若选择「仅存入原题与答案库（暂不记错题）」，不入复习队列、不占错题攻克水位
  const rev = await dbRef.get('reviews', saved.id).catch(() => null);
  if (archiveOnly) {
    if (rev) {
      await dbRef.put('reviews', {
        ...rev,
        inReview: false,
        reviewStatus: 'not_enrolled',
        nextDue: null,
        updatedAt: now,
        reviewUpdatedAt: now,
      });
    }
  } else if (rev) {
    // 为活性错题标记检索轨（1/7/30），保留 enrollToFourRoundReview 既有原生字段口径
    await dbRef.put('reviews', {
      ...rev,
      reviewTrack: 'retrieval_1_7_30',
      consecutivePasses: 0,
      updatedAt: now,
      reviewUpdatedAt: now,
    });
  }
  return enriched;
}

/**
 * 将「仅存入原题与答案库」的个人归档题一键转为正式错题并进入 1/7/30 检索复习轨。
 */
export async function promoteArchiveProblemToWrongBank(rec, { dbRef = db, now = Date.now() } = {}) {
  if (!rec || !rec.id) throw new Error('无效的归档题目');
  const nextExt = {
    ...(rec.mistakeCardExt || rec.data?.mistakeCardExt || {}),
    sourceArchiveOnly: false,
    cardStatus: 'active',
    reviewTrack: 'retrieval_1_7_30',
  };
  const nextData = rec.data ? { ...rec.data, mistakeCardExt: nextExt } : { mistakeCardExt: nextExt };
  const updated = {
    ...rec,
    sourceArchiveOnly: false,
    mistakeCardExt: nextExt,
    data: nextData,
    updatedAt: now,
  };
  await dbRef.put('problems', updated);

  const existingRev = await dbRef.get('reviews', rec.id).catch(() => null);
  const enrolledRev = enrollToFourRoundReview(
    {
      ...(existingRev || {}),
      problemId: rec.id,
      reviewTrack: 'retrieval_1_7_30',
      inReview: true,
      reviewStatus: 'active',
      mastered: false,
      round: 0,
      totalRounds: 3,
      consecutivePasses: 0,
      nextDue: startOfDay(now) + DAY,
      startAt: startOfDay(now),
      updatedAt: now,
      reviewUpdatedAt: now,
    },
    now
  );
  await dbRef.put('reviews', enrolledRev);
  return updated;
}

/**
 * 构造 AI / 免 API 阅卷式初诊提示词（支持原题 + 原始手写作答过程，预判 A/B/C 三类归口 + ★1~★5 定轨 + 识别薄弱点/单点动作）
 */
export function buildAiPreDiagPrompt(subject = 'physics', stemText = '') {
  const subj = normalizeSubjectKey(subject) || 'physics';
  const dict = getSubjectDictionary(subj);
  const leads = (dict?.leadModels || []).join('、');
  const supports = (dict?.supportModels || []).join('、');
  return [
    `你是高中${dict?.label || '理科'}教研阅卷助手。请结合题干与学生原始手写作答（如有图），严格按封闭词典做精准诊断，并**只输出合法 JSON**（不要 Markdown 围栏）：`,
    `1. 错因主类（category 必须为 A / B / C 之一）：`,
    `   - A：概念公式（定义/公式/二级结论记反或遗忘 → 进认知自测本 + 4 轮记忆复习）`,
    `   - B：模型思路（模型识别/过程切分/方法思路卡壳 → 进模型错题库 + 裸题快辨 3 轮）`,
    `   - C：动作失误（计算跳步/符号漏负号/漏画受力等纯执行动作失误 → 进失误统计仅计次）`,
    `2. 允许的主角模型（leadModel 必须从中选 1 个）：${leads}`,
    `3. 允许的配角接口/单点动作（supportModels 从中选 0~3 个，weakAction 选最核心 1 个）：${supports}`,
    `4. 结构拼装星级（difficulty 为 1~5 整数：1 单点直给 / 2 标准单模 / 3 单模伪装 / 4 多过程耦合 / 5 极端压轴）`,
    `5. 允许的细分病灶代码（pathology 严禁粗心/马虎）：A_knowledge / B_retrieval / C_execution / P1_model / P2_process / P3_tool / P4_calc`,
    `输出 JSON 格式：`,
    `{"category":"B","title":"12字以内题名","leadModel":"","weakAction":"","supportModels":[],"pathology":"B_retrieval","difficulty":3,"question":"若为A类填1句问","answer":"若为A类填1句答","wrongChain":"我当时想错了（惯性错路，1句话）","rightChain":"正确触发路径（通用念头与破题第一刀，1句话）","triggerSignals":["题干触发词1","触发词2"],"relaySteps":["步骤1","步骤2","步骤3"]}`,
    stemText ? `\n题干 / 作答文字：\n${stemText}` : '\n请结合所附原题及手写作答图片直接完成诊断。',
  ].join('\n');
}

/**
 * 解析免 API / AI 返回的理科诊断 JSON（自动兼容 Markdown 围栏与缺省字段）
 */
export function parseScienceDiagnosisJson(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
  if (!cleaned) return { ok: false, error: '请先粘贴外部 AI 返回的 JSON 诊断结果' };
  let parsed = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return { ok: false, error: 'JSON 格式解析失败，请确认完整复制了大括号内的内容' };
      }
    } else {
      return { ok: false, error: '未检测到合法 JSON 对象，请检查粘贴内容' };
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '返回结果必须是 JSON 对象' };
  }
  const catRaw = String(parsed.category || '').trim().toUpperCase();
  const category = ['A', 'B', 'C'].includes(catRaw)
    ? catRaw
    : parsed.pathology === 'A_knowledge'
      ? 'A'
      : parsed.pathology === 'C_execution' || parsed.pathology === 'P4_calc'
        ? 'C'
        : 'B';
  return {
    ok: true,
    data: {
      category,
      title: String(parsed.title || '').trim(),
      leadModel: String(parsed.leadModel || '').trim(),
      weakAction: String(parsed.weakAction || (Array.isArray(parsed.supportModels) ? parsed.supportModels[0] : '') || '').trim(),
      supportModels: Array.isArray(parsed.supportModels) ? parsed.supportModels.filter(Boolean) : [],
      pathology: PATHOLOGY_CODES.includes(parsed.pathology) ? parsed.pathology : (category === 'A' ? 'A_knowledge' : category === 'C' ? 'C_execution' : 'B_retrieval'),
      difficulty: Math.max(1, Math.min(5, Math.round(Number(parsed.difficulty) || 3))),
      question: String(parsed.question || '').trim(),
      answer: String(parsed.answer || '').trim(),
      wrongChain: String(parsed.wrongChain || '').trim(),
      rightChain: String(parsed.rightChain || '').trim(),
      triggerSignals: Array.isArray(parsed.triggerSignals) ? parsed.triggerSignals.filter(Boolean) : [],
      relaySteps: Array.isArray(parsed.relaySteps) ? parsed.relaySteps.filter(Boolean) : [],
    },
  };
}
