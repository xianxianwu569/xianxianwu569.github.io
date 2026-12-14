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
  PHYSICS_FAULTS,
  PHYSICS_MODEL_GROUPS,
  NO_MODEL_SUBFAMILIES,
  PHYSICS_BANNED_VAGUE_FIRST_BLADES,
  isVaguePhysicsFirstBlade,
  MATH_FIVE_GRIDS,
  MATH_CALC_FAULTS,
  MATH_READING_FAULTS,
  MATH_WRITING_FAULTS,
  MATH_RETRIEVAL_FAULTS,
  MATH_EXPENSIVE_QUALIFIERS,
  MATH_BANNED_HINDSIGHT_WORDS,
  findMathHindsightWord,
  getSubjectDictionary,
  normalizeSubjectKey,
} from './taxonomy-dictionary.js';
import { containsBannedFaultWord, recordActionMistake } from './bank-usage.js';
import { parseTolerantJson } from './safe-json.js';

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
    // V2.0 物理专属工程字段
    freeConditions = [],
    interfaceCoupling = '',
    processSegments = [],
    noModelSubfamily = '',
    // V2.0 数学专属工程字段
    mathGrid = '',
    mathFaultDetail = '',
    expensiveQualifiers = [],
    conditionTrace = [],
    triggerEntry = null,
    decisionGap = null,
    verifyAction = '',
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
    extraImages = [],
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

  // V2.0 物理工程字段规范化
  const cleanFreeConditions = cleanList(freeConditions);
  const cleanInterfaceCoupling = String(interfaceCoupling || '').trim();
  const cleanNoModelSub = String(noModelSubfamily || '').trim();
  const cleanProcessSegments = (Array.isArray(processSegments) ? processSegments : [])
    .filter((seg) => seg && typeof seg === 'object')
    .map((seg) => ({
      eventTrigger: String(seg.eventTrigger || '').trim(),
      askedTarget: String(seg.askedTarget || '').trim(),
      singleLaw: String(seg.singleLaw || '').trim(),
    }))
    .filter((seg) => seg.eventTrigger || seg.askedTarget || seg.singleLaw);

  // V2.0 数学工程字段规范化
  const validGridKeys = MATH_FIVE_GRIDS.map((g) => g.key);
  const cleanMathGrid = validGridKeys.includes(String(mathGrid || '').trim()) ? String(mathGrid).trim() : '';
  const cleanMathFaultDetail = String(mathFaultDetail || '').trim();
  const cleanQualifiers = cleanList(expensiveQualifiers);
  const cleanConditionTrace = (Array.isArray(conditionTrace) ? conditionTrace : [])
    .filter((c) => c && typeof c === 'object')
    .map((c) => ({
      condition: String(c.condition || c.cue || '').trim(),
      translation: String(c.translation || '').trim(),
      unused: Boolean(c.unused),
    }))
    .filter((c) => c.condition || c.translation);
  const cleanTriggerEntry =
    triggerEntry && typeof triggerEntry === 'object' && (triggerEntry.see || triggerEntry.firstMove || triggerEntry.failSignal)
      ? {
          see: String(triggerEntry.see || '').trim(),
          firstMove: String(triggerEntry.firstMove || '').trim(),
          cost: ['短', '中', '长'].includes(String(triggerEntry.cost || '').trim()) ? String(triggerEntry.cost).trim() : String(triggerEntry.cost || '').trim(),
          failSignal: String(triggerEntry.failSignal || '').trim(),
        }
      : null;
  const cleanDecisionGap =
    decisionGap && typeof decisionGap === 'object' && (decisionGap.myFirstBlade || decisionGap.stuckAt || decisionGap.rightBlade || decisionGap.gapAnchor)
      ? {
          myFirstBlade: String(decisionGap.myFirstBlade || '').trim(),
          stuckAt: String(decisionGap.stuckAt || '').trim(),
          rightBlade: String(decisionGap.rightBlade || '').trim(),
          gapAnchor: String(decisionGap.gapAnchor || '').trim(),
        }
      : null;
  const cleanVerifyAction = String(verifyAction || '').trim();

  if (!cleanTitle && !cleanStem && !imageBlob) {
    throw new Error('请至少填写题目标题/题干，或粘贴原题截图');
  }
  assertNoBannedWords(
    cleanTitle,
    cleanWrong,
    cleanRight,
    cleanMathFaultDetail,
    cleanDecisionGap?.myFirstBlade || '',
    cleanDecisionGap?.stuckAt || '',
    ...cleanSignals
  );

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
  for (let i = 0; i < (Array.isArray(extraImages) ? extraImages.length : 0); i++) {
    const ex = extraImages[i];
    const exBlob = ex?.blob || ex;
    if (!exBlob || typeof exBlob !== 'object') continue;
    const exId = uid('img');
    const exName = ex?.name || `handwriting-${now}-${i + 1}.jpg`;
    await dbRef.put('images', {
      id: exId,
      problemId: probId,
      role: ex?.role || 'handwriting',
      name: exName,
      size: exBlob.size || 0,
      blob: exBlob,
      createdAt: now,
      updatedAt: now,
    });
    files.push({ id: exId, name: exName, size: exBlob.size || 0 });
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
    // V2.0 物理专属工程字段
    ...(cleanFreeConditions.length ? { freeConditions: cleanFreeConditions } : {}),
    ...(cleanInterfaceCoupling ? { interfaceCoupling: cleanInterfaceCoupling } : {}),
    ...(cleanProcessSegments.length ? { processSegments: cleanProcessSegments } : {}),
    ...(cleanNoModelSub ? { noModelSubfamily: cleanNoModelSub } : {}),
    // V2.0 数学专属工程字段
    ...(cleanMathGrid ? { mathGrid: cleanMathGrid } : {}),
    ...(cleanMathFaultDetail ? { mathFaultDetail: cleanMathFaultDetail } : {}),
    ...(cleanQualifiers.length ? { expensiveQualifiers: cleanQualifiers } : {}),
    ...(cleanConditionTrace.length ? { conditionTrace: cleanConditionTrace } : {}),
    ...(cleanTriggerEntry ? { triggerEntry: cleanTriggerEntry } : {}),
    ...(cleanDecisionGap ? { decisionGap: cleanDecisionGap } : {}),
    ...(cleanVerifyAction ? { verifyAction: cleanVerifyAction } : {}),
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

  const mathBookSync =
    subj === 'math' && (cleanConditionTrace.length || cleanTriggerEntry || cleanDecisionGap || cleanVerifyAction)
      ? {
          knowledgePoints: cleanLead ? [cleanLead, ...cleanSupports] : cleanSupports,
          anchors: cleanConditionTrace.map((c) => ({
            cue: c.condition,
            translation: c.translation,
            why: c.unused ? '⚠ 未用条件即锚点（必用此条件破局）' : '题干关键条件',
          })),
          toolbox: cleanTriggerEntry
            ? [
                {
                  name: cleanTriggerEntry.firstMove || cleanLead || '核心工具',
                  role: 'primary',
                  trigger: cleanTriggerEntry.see,
                  cost: cleanTriggerEntry.cost || '中',
                  costNote: '',
                  failSignal: cleanTriggerEntry.failSignal,
                },
              ]
            : [],
          pitfalls: [cleanMathFaultDetail, cleanDecisionGap?.stuckAt].filter(Boolean),
          defaultPrescription: cleanDecisionGap?.rightBlade || cleanRight || '',
          verifyAction: cleanVerifyAction,
          decisionGap: cleanDecisionGap,
        }
      : undefined;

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
    ...(mathBookSync ? { mathBook: mathBookSync } : {}),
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
    ? { ...norm.data, ...(mathBookSync ? { mathBook: mathBookSync } : {}), fingerprint: rawProb.fingerprint, mistakeCardExt }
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
    // 为活性错题标记检索轨（1/7/30），Day 0 仅建档，第 1 轮到期日严格设为「录入日 + 1 天」
    await dbRef.put('reviews', {
      ...rev,
      reviewTrack: 'retrieval_1_7_30',
      consecutivePasses: 0,
      startAt: rev.startAt || now,
      nextDue: startOfDay(now) + DAY,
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
 * V2.0 物理专属 AI / 免 API 阅卷预诊提示词（严格落地《高考物理应试工程手册》）
 * - 绑定 25+1 封闭模型库，明确区分「主角模型」与「配角接口模型」，30 秒无约束结构归「无模型题」；
 * - 强制输出 4 个物理工程字段：freeConditions[] / interfaceCoupling / processSegments[] / faultCode(P1~P4)；
 * - 严禁在「正确触发路径 / 第一刀」中输出「牛顿定律」「能量守恒」「受力分析」等章节大词。
 */
export function buildPhysicsDiagPrompt(stemText = '') {
  const dict = getSubjectDictionary('physics');
  const modelCatalog = PHYSICS_MODEL_GROUPS.map((g) => `  - ${g.label}：${g.models.join('、')}`).join('\n');
  const supports = (dict?.supportModels || []).join('、');
  const faultDesc = PHYSICS_FAULTS.map((f) => `${f.code}（${f.label}）`).join(' / ');
  const bannedVague = PHYSICS_BANNED_VAGUE_FIRST_BLADES.slice(0, 7).join('、');
  return [
    '你是《高考物理应试工程手册》教研阅卷专家。请结合原题与学生手写作答（如有图），严格按物理 25+1 封闭模型库与事件点工程口径诊断，并**只输出合法 JSON**（不要 Markdown 围栏）：',
    '【一、主配角模型判定（25+1 封闭词典，严禁自造模型名）】',
    modelCatalog,
    `- 区分主角与配角：leadModel 填最核心的 1 个主角模型；supportModels 填 0~3 个配角接口/支撑动作（可选：${supports}）。`,
    `- 若 30 秒内无固定约束结构，leadModel 填「无模型题」，并在 noModelSubfamily 标明子家族之一：${NO_MODEL_SUBFAMILIES.join(' / ')}。`,
    '【二、四大核心物理工程字段（必填）】',
    '1. freeConditions[]：认出该模型后**白送的默认条件**（如“轻绳只能拉不能推”“双杆无外力动量守恒”“完全非弹性碰后共速”）；',
    '2. interfaceCoupling：主配角接口如何衔接（前段输出什么物理量交给后段，或两条并行过程线在哪里时间对齐）；',
    '3. processSegments[]：按**事件点**切分过程（如离开斜面、进入磁场、共速、碰撞瞬间、绳绷紧），每段必须写明：',
    '   - eventTrigger（事件点类型与题干依据）',
    '   - askedTarget（按本问所求量倒推该用哪条方程）',
    '   - singleLaw（一段一定律：写出本段唯一主控定律与针对对象）',
    `4. faultCode（物理四类卡点严选 1 项，严禁粗心/马虎）：${faultDesc}`,
    '【三、可执行第一刀禁令】',
    `- 严禁在 rightChain（正确触发路径/第一刀）中只写「${bannedVague}」等章节大词！必须写具体可执行的物理动作（如“先画入射点速度垂线 + 左手判向定圆心侧，再用出射转角定圆心角”）。`,
    '【四、错因主类 category】A=概念公式 / B=模型思路 / C=动作失误；结构拼装星级 difficulty 为 1~5 整数（1 单点直给 / 2 标准单模 / 3 单模伪装 / 4 多过程耦合 / 5 极端压轴）。',
    '【输出严格 JSON 格式】',
    JSON.stringify(
      {
        category: 'B',
        title: '12字以内题名',
        leadModel: '25+1 封闭模型名之一',
        noModelSubfamily: '仅无模型题填写：纯运动学|图像即模型|新情境与超定条件，否则留空',
        weakAction: '最核心1个配角接口或单点动作',
        supportModels: ['配角接口1'],
        faultCode: 'P1_model | P2_process | P3_tool | P4_calc',
        pathology: 'P1_model | P2_process | P3_tool | P4_calc | A_knowledge | C_execution',
        difficulty: 3,
        freeConditions: ['认出模型白送的默认条件1', '白送默认条件2'],
        interfaceCoupling: '前段输出物理量交给后段 / 并行时间对齐点说明',
        processSegments: [
          {
            eventTrigger: '事件点类型与题干依据（如：滑块滑至最高点脱离轨道）',
            askedTarget: '按本问所求量倒推（如：求最低点支持力→需先求最低点速度v）',
            singleLaw: '一段一定律（如：对滑块从最高点到最低点列动能定理）',
          },
        ],
        question: '若为A类填1句问',
        answer: '若为A类填1句答',
        wrongChain: '我当时想错了（具体惯性错路，禁粗心）',
        rightChain: '可执行的物理第一刀与通用念头（严禁只写牛顿定律/能量守恒/受力分析等泛词）',
        triggerSignals: ['题干硬触发词1', '图像/几何特征2'],
        relaySteps: ['逐行遮罩步1', '逐行遮罩步2', '逐行遮罩步3'],
      },
      null,
      2
    ),
    stemText ? `\n【原题与作答】\n${stemText}` : '\n请结合所附原题及手写作答图片直接完成物理工程诊断。',
  ].join('\n');
}

/**
 * V2.0 数学专属 AI / 免 API 阅卷预诊提示词（严格落地《高考数学解题手册》）
 * - 彻底移除物理 P1~P4 与「主角模型」外壳；
 * - 严格按数学五格归因表（知识/运算10类/审题4类+12+6最贵限定词/书写5类/检索2类），禁用粗心；
 * - 强制输出 5 个数学工程字段：mathGrid+fault / conditionTrace(未用条件即锚点) / triggerEntry(三列) / decisionGap(禁注意到) / verifyAction(10秒验算)。
 */
export function buildMathDiagPrompt(stemText = '') {
  const dict = getSubjectDictionary('math');
  const tools = (dict?.leadModels || []).join('、');
  const supports = (dict?.supportModels || []).join('、');
  const gridDesc = MATH_FIVE_GRIDS.map((g) => `  - ${g.key}（${g.label}）：${g.faults.join(' / ')}`).join('\n');
  const q12 = MATH_EXPENSIVE_QUALIFIERS.explicit12.join('、');
  const q6 = MATH_EXPENSIVE_QUALIFIERS.implicit6.join('、');
  const bannedHindsight = MATH_BANNED_HINDSIGHT_WORDS.join('、');
  return [
    '你是《高考数学解题手册》前向搜索教研专家。请结合原题与学生手写作答（如有图），彻底摒弃“注意到”式马后炮和“粗心”敷衍词，严格按数学五格归因与活工具箱口径诊断，并**只输出合法 JSON**（不要 Markdown 围栏）：',
    '【一、数学五格归因表（彻底独立于物理，严禁使用 P1~P4，严禁写“粗心/马虎/大意/没看清”）】',
    gridDesc,
    `- 审题最贵限定词（12 显性 + 6 隐含）：`,
    `  显性12：${q12}`,
    `  隐含6：${q6}`,
    '【二、五大数学核心工程字段（必填）】',
    '1. mathGrid + mathFaultDetail + expensiveQualifiers[]：明确落在哪一格（knowledge/calc/reading/writing/retrieval）、对应具体故障名（如运算10类中的“掉负号/漏项/平方忘平方”等）及本题命中的最贵限定词；',
    '2. conditionTrace[]（条件溯源 + 未用条件即锚点）：列出题干关键条件与隐含条件翻译；若某条件尚未用到，标 unused:true 发出「未用条件即锚点」警报；',
    '3. triggerEntry（活工具箱/触发表三列）：',
    '   - see：题干直接能看见的字词、结构或式子（**严禁写章节名/题型名**）',
    '   - firstMove：立刻能落笔写下的第一个式子或变形动作（**严禁写抽象名词**如“数形结合/分类讨论”）',
    '   - cost：计算代价（短 / 中 / 长）',
    '   - failSignal：出现什么苗头立刻止损换刀（如“消元后出现三次以上高次式”“求导后仍含双参无法判号”）',
    `4. decisionGap（前向搜索决策链回写，**明文禁用「${bannedHindsight}」等马后炮词汇**）：`,
    '   - myFirstBlade：我先想到的第一把刀',
    '   - stuckAt：卡在哪一步 / 触发了哪个换刀警报信号',
    '   - rightBlade：应该换成的刀（具体动作）',
    '   - gapAnchor：差距锚点（为什么当时没看到这个切口）',
    '5. verifyAction（10 秒固定验算动作）：如“代 n=1 验证通项与首项”“查取等条件是否在给定区间内”“法向量点乘原向量验证为0”“核验 Δ>0 与斜率存在”。',
    `【三、核心工具标签（供错题库索引）】leadModel 从中选 1 个：${tools}；supportModels 选 0~3 个：${supports}。`,
    '【四、错因主类 category】A=概念公式（对应 knowledge）/ B=模型思路（对应 retrieval）/ C=动作失误（对应 calc/reading/writing）；结构拼装星级 difficulty 为 1~5 整数。',
    '【输出严格 JSON 格式】',
    JSON.stringify(
      {
        category: 'B',
        title: '12字以内题名',
        leadModel: '核心数学工具标签',
        weakAction: '最核心1个支撑技巧或具体故障',
        supportModels: ['支撑技巧1'],
        mathGrid: 'knowledge | calc | reading | writing | retrieval',
        mathFaultDetail: '具体故障（如：掉负号 / 漏读 / 缺Δ>0 / 走两步卡住未换刀）',
        expensiveQualifiers: ['本题命中的最贵限定词1'],
        pathology: 'A_knowledge | B_retrieval | C_execution',
        difficulty: 3,
        conditionTrace: [
          { condition: '题干原句条件或式子', translation: '符号翻译/等价转化', unused: false },
          { condition: '容易被漏掉的条件', translation: '隐含约束（如真数>0）', unused: true },
        ],
        triggerEntry: {
          see: '题干直接可见的字或式子（禁章节题型名）',
          firstMove: '立刻能落笔的第一个具体式子（禁抽象名词）',
          cost: '短 | 中 | 长',
          failSignal: '出现什么苗头立刻止损换刀',
        },
        decisionGap: {
          myFirstBlade: '我先想到的第一把刀',
          stuckAt: '卡在哪一步 / 触发了什么换刀警报',
          rightBlade: '应该换成的具体刀法',
          gapAnchor: '差距锚点（严禁写“注意到/易知”）',
        },
        verifyAction: '10 秒固定验算动作（如代 n=1 / 查取等 / 法向量点乘 / 查 Δ>0）',
        question: '若为A类填1句问',
        answer: '若为A类填1句答',
        wrongChain: '我的第一把刀与卡死点（禁粗心）',
        rightChain: '应该换成的具体第一笔与差距锚点（禁“注意到”）',
        triggerSignals: ['裸题可见结构1', '裸题可见结构2'],
        relaySteps: ['前向推演步1', '前向推演步2', '10秒验算步'],
      },
      null,
      2
    ),
    stemText ? `\n【原题与作答】\n${stemText}` : '\n请结合所附原题及手写作答图片直接完成数学前向搜索诊断。',
  ].join('\n');
}

/**
 * 统一入口（向后兼容）：按学科严格分流至物理版或数学版专属预诊 Prompt。
 */
export function buildAiPreDiagPrompt(subject = 'physics', stemText = '') {
  const subj = normalizeSubjectKey(subject) || 'physics';
  if (subj === 'math') return buildMathDiagPrompt(stemText);
  return buildPhysicsDiagPrompt(stemText);
}

/**
 * 解析免 API / AI 返回的理科诊断 JSON（统一走 parseTolerantJson，兼容 LaTeX 单反斜杠、代码块围栏、首尾废话、中文引号与旧版 JSON）
 */
export function parseScienceDiagnosisJson(rawText, subject = '') {
  const subjLabel = normalizeSubjectKey(subject) === 'math' ? '数学诊断 JSON' : normalizeSubjectKey(subject) === 'physics' ? '物理诊断 JSON' : '理科诊断 JSON';
  const res = parseTolerantJson(rawText, { expect: 'object', label: subjLabel });
  if (!res.ok) return { ok: false, error: res.error };
  const parsed = res.data;

  const subj = normalizeSubjectKey(subject || parsed.subject) || '';
  const rawGrid = String(parsed.mathGrid || '').trim();
  const matchedGrid = MATH_FIVE_GRIDS.find(
    (g) => g.key === rawGrid || g.code === rawGrid || g.label === rawGrid || (rawGrid && g.label.startsWith(rawGrid))
  );
  const mathGrid = matchedGrid ? matchedGrid.key : '';

  const catRaw = String(parsed.category || '').trim().toUpperCase();
  const faultCodeRaw = String(parsed.faultCode || parsed.pathology || '').trim();
  const category = ['A', 'B', 'C'].includes(catRaw)
    ? catRaw
    : mathGrid === 'knowledge' || parsed.pathology === 'A_knowledge'
      ? 'A'
      : ['calc', 'reading', 'writing'].includes(mathGrid) || parsed.pathology === 'C_execution' || faultCodeRaw === 'P4_calc'
        ? 'C'
        : 'B';

  // 物理 4 工程字段
  const freeConditions = cleanList(parsed.freeConditions);
  const interfaceCoupling = String(parsed.interfaceCoupling || '').trim();
  const noModelSubfamily = String(parsed.noModelSubfamily || '').trim();
  const processSegments = (Array.isArray(parsed.processSegments) ? parsed.processSegments : [])
    .filter((s) => s && typeof s === 'object')
    .map((s) => ({
      eventTrigger: String(s.eventTrigger || '').trim(),
      askedTarget: String(s.askedTarget || '').trim(),
      singleLaw: String(s.singleLaw || '').trim(),
    }))
    .filter((s) => s.eventTrigger || s.askedTarget || s.singleLaw);
  const physFaultCodes = PHYSICS_FAULTS.map((f) => f.code);
  const faultCode = physFaultCodes.includes(faultCodeRaw) ? faultCodeRaw : '';

  // 数学 5 工程字段
  const mathFaultDetail = String(parsed.mathFaultDetail || '').trim();
  const expensiveQualifiers = cleanList(parsed.expensiveQualifiers);
  const conditionTrace = (Array.isArray(parsed.conditionTrace) ? parsed.conditionTrace : [])
    .filter((c) => c && typeof c === 'object')
    .map((c) => ({
      condition: String(c.condition || c.cue || '').trim(),
      translation: String(c.translation || '').trim(),
      unused: Boolean(c.unused),
    }))
    .filter((c) => c.condition || c.translation);
  const rawTrig = parsed.triggerEntry && typeof parsed.triggerEntry === 'object' ? parsed.triggerEntry : null;
  const triggerEntry =
    rawTrig && (rawTrig.see || rawTrig.firstMove || rawTrig.failSignal)
      ? {
          see: String(rawTrig.see || '').trim(),
          firstMove: String(rawTrig.firstMove || '').trim(),
          cost: String(rawTrig.cost || '').trim(),
          failSignal: String(rawTrig.failSignal || '').trim(),
        }
      : null;
  const rawGap = parsed.decisionGap && typeof parsed.decisionGap === 'object' ? parsed.decisionGap : null;
  const decisionGap =
    rawGap && (rawGap.myFirstBlade || rawGap.stuckAt || rawGap.rightBlade || rawGap.gapAnchor)
      ? {
          myFirstBlade: String(rawGap.myFirstBlade || '').trim(),
          stuckAt: String(rawGap.stuckAt || '').trim(),
          rightBlade: String(rawGap.rightBlade || '').trim(),
          gapAnchor: String(rawGap.gapAnchor || '').trim(),
        }
      : null;
  const verifyAction = String(parsed.verifyAction || '').trim();

  // 病灶代码：数学彻底禁止落入物理 P1~P4
  let pathology = PATHOLOGY_CODES.includes(parsed.pathology)
    ? parsed.pathology
    : (faultCode && subj !== 'math' ? faultCode : '');
  if (subj === 'math' && /^P[1-4]_/.test(pathology)) {
    pathology = '';
  }
  if (!pathology) {
    if (mathGrid) {
      pathology = MATH_FIVE_GRIDS.find((g) => g.key === mathGrid)?.pathology || 'B_retrieval';
    } else {
      pathology = category === 'A' ? 'A_knowledge' : category === 'C' ? 'C_execution' : 'B_retrieval';
    }
  }

  const wrongChain =
    String(parsed.wrongChain || '').trim() ||
    [decisionGap?.myFirstBlade, decisionGap?.stuckAt].filter(Boolean).join(' → ');
  const rightChain =
    String(parsed.rightChain || '').trim() ||
    [decisionGap?.rightBlade, decisionGap?.gapAnchor].filter(Boolean).join('（锚点：') + (decisionGap?.rightBlade && decisionGap?.gapAnchor ? '）' : '') ||
    triggerEntry?.firstMove ||
    '';

  const triggerSignals = Array.isArray(parsed.triggerSignals) && parsed.triggerSignals.length
    ? parsed.triggerSignals.filter(Boolean)
    : triggerEntry?.see
      ? [triggerEntry.see]
      : [];

  const vagueFirstBladeWarning = subj !== 'math' && isVaguePhysicsFirstBlade(rightChain)
    ? `检测到物理第一刀疑似泛词「${rightChain}」，建议改为具体可执行动作`
    : '';
  const hindsightHit = findMathHindsightWord(
    `${rightChain} ${decisionGap?.rightBlade || ''} ${decisionGap?.gapAnchor || ''}`
  );
  const hindsightWarning = subj === 'math' && hindsightHit
    ? `检测到数学马后炮词「${hindsightHit}」，建议改为前向搜索触发信号`
    : '';

  return {
    ok: true,
    data: {
      category,
      title: String(parsed.title || '').trim(),
      stem: String(parsed.stem || parsed.ocrText || '').trim(),
      leadModel: String(parsed.leadModel || '').trim(),
      noModelSubfamily,
      weakAction: String(parsed.weakAction || mathFaultDetail || (Array.isArray(parsed.supportModels) ? parsed.supportModels[0] : '') || '').trim(),
      supportModels: Array.isArray(parsed.supportModels) ? parsed.supportModels.filter(Boolean) : [],
      faultCode,
      pathology,
      difficulty: Math.max(1, Math.min(5, Math.round(Number(parsed.difficulty) || 3))),
      question: String(parsed.question || '').trim(),
      answer: String(parsed.answer || '').trim(),
      wrongChain,
      rightChain,
      triggerSignals,
      relaySteps: Array.isArray(parsed.relaySteps) ? parsed.relaySteps.filter(Boolean) : [],
      // 物理 4 工程字段
      freeConditions,
      interfaceCoupling,
      processSegments,
      vagueFirstBladeWarning,
      // 数学 5 工程字段
      mathGrid,
      mathFaultDetail,
      expensiveQualifiers,
      conditionTrace,
      triggerEntry,
      decisionGap,
      verifyAction,
      hindsightWarning,
    },
  };
}
