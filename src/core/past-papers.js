/**
 * 「我的题库」核心引擎（单题入库：历年真题 / 同步练习 / 教辅精选）：
 * - 内置高频高考真题种子灌库（内置版本升级时自动刷新结构，绝不覆盖用户自定义新增）
 * - 物理题按《高考物理应试工程手册》结构（主角/配角模型 + 白赚条件 + 审题切分/事件点 + 工具骨架 + 高频陷阱）
 * - 数学题按《数学解题大法》结构（触发信号 + 核心坑点 + 破题思路 + 参考答案）
 * - 支持按学科隔离 + 模型/信号/坑点匹配同类题，并提供物理模型权重诊断表
 */
import { db } from './db.js';
import { uid } from './dom.js';
import { inferSubject, normalizeProblem, defaultDomainForSubject, normalizeSubjectKey } from './schema.js';
import { inferSubjectFromText, inferTagsFromText } from './boards.js';
import { getReservePool, RESERVE_SOURCE_TYPE } from './reserve-bank.js';
import { scoreCandidate } from './similarity.js';
import { collectReserveStemImages } from './image-resolver.js';
import { PHYSICS_MODELS, resolveClosedPhysicsModel } from './taxonomy-dictionary.js';

/**
 * 题库来源类型。
 * 「曾经做过的练习题」由后台储备题库（687 条理科指纹题）使用，
 * 这类题平时在前台完全隐藏，仅在点类似题按钮或后台题库管理入口可见。
 */
export const SOURCE_TYPES = ['历年真题', '同步练习', '教辅精选', RESERVE_SOURCE_TYPE];

export const DIFFICULTY_TIERS = [
  { key: 1, short: '一阶', label: '一阶 · 母题巩固', tone: 'tier1', desc: '单模型 / 单核心考点标准情景，先把基础动作练稳' },
  { key: 2, short: '二阶', label: '二阶 · 变式提速', tone: 'tier2', desc: '换情境、加 1 个隐藏条件或反问，检验真懂' },
  { key: 3, short: '三阶', label: '三阶 · 压轴综合', tone: 'tier3', desc: '多模型叠加或临界讨论，高考压轴拔高冲刺' },
];

export function normalizeTier(val) {
  const n = Number(val);
  if (n === 1 || n === 2 || n === 3) return n;
  return 2;
}

export function getTierMeta(val) {
  const k = normalizeTier(val);
  return DIFFICULTY_TIERS.find((t) => t.key === k) || DIFFICULTY_TIERS[1];
}

const PASSED_KEY = 'siyan_pp_passed_v1';

export function getPassedPaperIds() {
  try {
    const raw = JSON.parse(localStorage.getItem(PASSED_KEY) || '[]');
    return new Set(Array.isArray(raw) ? raw : []);
  } catch {
    return new Set();
  }
}

export function markPastPaperPassed(paperId, passed = true) {
  const s = getPassedPaperIds();
  if (passed) s.add(paperId);
  else s.delete(paperId);
  try {
    localStorage.setItem(PASSED_KEY, JSON.stringify([...s]));
  } catch {}
  return s;
}

/**
 * 把一道同类题（pastPapers 记录或后台储备题视图）收进前台错题本，并排入四轮复习。
 *
 * 【红线】一律 `isReserve: false` —— 用户显式「收入错题本」后它就是前台正式错题，
 * 由 `db.saveProblem()` 内部统一走 `enrollToFourRoundReview()` 入队。
 * 储备题的指纹会一并带入，供后续同类题检索复用。
 *
 * @param {object} paper pastPapers 记录或 reserveItemToPaperView() 的产物
 * @returns {Promise<object>} 保存后的题目记录
 */
export async function savePastPaperToWrongBank(paper) {
  const subj = paper?.subject || inferSubjectFromText(`${paper?.title || ''} ${paper?.stem || ''}`);
  const tierMeta = getTierMeta(paper?.tier);
  const fp = paper?.fingerprint && typeof paper.fingerprint === 'object' ? paper.fingerprint : null;
  const origAnalysis = [paper.analysis, paper.answer].filter((x) => String(x || '').trim()).join('\n\n');
  const origAnalysisImages = (Array.isArray(paper.analysisImages) ? paper.analysisImages : [])
    .map((im) => (typeof im === 'string' ? { src: im, name: '原书解析图' } : { src: im?.src || '', name: im?.name || '原书解析图' }))
    .filter((im) => im.src);
  const stemImgs = collectReserveStemImages(paper);
  const mistakeCardExt = {
    cardStatus: 'active',
    pathology: 'B_retrieval',
    leadModel: paper.modelRole?.main || fp?.leadModel || paper.topic || '',
    supportModels: paper.modelRole?.supporting || fp?.supportModels || [],
    wrongChain: '',
    rightChain: fp?.skeleton || paper.idea || '',
    triggerSignals: fp?.triggerSignals || paper.anchors || [],
    relaySteps: (paper.toolSkeleton && paper.toolSkeleton.length ? paper.toolSkeleton : (fp?.skeleton ? [fp.skeleton] : [])),
    pitfallExamples: [],
    reviewTrack: 'retrieval_1_7_30',
    generalizable: false,
    isClassicMaster: false,
    difficulty: Number(fp?.difficulty) || (Number(paper.tier) >= 3 ? 4 : 3),
    ...(origAnalysis ? { originalAnalysis: origAnalysis } : {}),
    ...(origAnalysisImages.length ? { originalAnalysisImages: origAnalysisImages } : {}),
    ...(stemImgs.length ? { stemImages: stemImgs } : {}),
    ...(paper.id ? { sourceBankId: paper.id } : {}),
  };
  const rawProb = {
    meta: {
      subject: subj,
      type: 'calculation',
      domain: defaultDomainForSubject(subj),
      title: paper.title || '同类训练错题',
      source: `${paper.year || ''} ${paper.region || ''} · ${tierMeta.short}`.trim(),
      modules: [paper.topic || fp?.leadModel || '综合'],
    },
    problem: {
      sentences: String(paper.stem || '')
        .split(/\n+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t, i) => ({ id: `S${i + 1}`, text: t })),
      subQuestions: [],
      ocrText: paper.stem || '',
      ...(origAnalysis ? { originalAnalysis: origAnalysis } : {}),
    },
    calculation: {
      modelMap: paper.modelRole?.main || fp?.leadModel ? { main: paper.modelRole?.main || fp.leadModel } : undefined,
      ...(origAnalysis ? { analysis: origAnalysis } : {}),
      derivation: {
        steps: (paper.toolSkeleton && paper.toolSkeleton.length
          ? paper.toolSkeleton
          : (paper.idea ? [paper.idea] : [])
        ).map((sk, idx) => ({ title: `关键步骤 ${idx + 1}`, skeleton: sk })),
      },
      pitfallSummary: paper.pitfalls || fp?.pitfalls || [],
    },
    ...(fp ? { fingerprint: fp } : {}),
    mistakeCardExt,
  };
  const norm = normalizeProblem(rawProb);
  const data = norm.ok ? { ...norm.data, ...(fp ? { fingerprint: fp } : {}), mistakeCardExt } : rawProb;
  // 显式 isReserve: false —— 收入错题本后即为前台正式错题
  const saved = await db.saveProblem(data, { ocrText: paper.stem || '', isReserve: false });
  const finalRec = { ...saved, mistakeCardExt };
  await db.put('problems', finalRec);
  return finalRec;
}

export const DRILL_ACTIONS = [
  { key: 'model', label: '找模型（主角+配角）', subject: 'physics', tip: '20 秒内只说出主角模型、接口配角及认出模型白赚的默认条件，不计算！' },
  { key: 'split', label: '切过程（找事件点）', subject: 'physics', tip: '只列事件点清单（受力突变/速度突变/临界「恰好」）并判断是否画两条并行过程线！' },
  { key: 'tool', label: '选工具（设问倒推）', subject: 'physics', tip: '不列方程！只根据设问走决策树，说出每一段用哪一条主定律（一段一定律）！' },
  { key: 'graph', label: '读图像（斜率/面积/截距）', subject: 'physics', tip: '不看题干数字！先写出横纵轴单位、斜率意义、面积意义、截距与折点！' },
  { key: 'math_signal', label: '数学找触发信号', subject: 'math', tip: '60 秒裸题只说「看到哪个信号词 → 调用哪把工具刀 + 避开哪个坑点」，不动笔硬算！' },
];

/**
 * 物理封闭模型目录（唯一权威源：taxonomy-dictionary.js 的 25+1 体系）
 * 彻底废除旧版 12 类关键词硬猜表，严禁按题干子串盲猜模型。
 */
export const PHYS_MODEL_CATALOG = Object.freeze(
  PHYSICS_MODELS.map((m, idx) =>
    Object.freeze({
      key: m.name,
      rank: idx + 1,
      role: m.role,
      tier: m.groupLabel,
      topicId: m.topicId,
      subfamilies: m.subfamilies || null,
    })
  )
);

/**
 * 按封闭词典读取物理题模型归类：
 * 仅信任显式标注字段（mistakeCardExt / fingerprint / modelMap / motherModel / meta.modules 中的精确封闭词典名），
 * 绝不对题干或 OCR 做关键词正则乱猜；无归类时诚实返回「待归类」。
 */
export function inferPhysicsModelKey(rec) {
  const data = rec?.data || rec || {};
  const meta = data?.meta || rec?.meta || {};
  const candidates = [
    rec?.mistakeCardExt?.leadModel,
    data?.mistakeCardExt?.leadModel,
    rec?.fingerprint?.leadModel,
    data?.fingerprint?.leadModel,
    data?.calculation?.modelMap?.main,
    data?.choice?.modeling?.motherModel,
    rec?.modelRole?.main,
    rec?.leadModel,
    ...(Array.isArray(meta?.modules) ? meta.modules : []),
  ];
  for (const raw of candidates) {
    const resolved = resolveClosedPhysicsModel(raw);
    if (resolved) return resolved;
  }
  return '待归类';
}

export function getPhysicsModelMeta(key) {
  return PHYS_MODEL_CATALOG.find((m) => m.key === key) || { key: key || '待归类', rank: 99, role: 'unclassified', tier: '待归类' };
}

let seedLoaded = false;

export async function seedPastPapersToDB() {
  if (seedLoaded) return;
  seedLoaded = true;
  try {
    const res = await fetch('src/data/past-papers.json?v=3');
    if (!res.ok) return;
    const list = await res.json();
    if (!Array.isArray(list)) return;
    for (const item of list) {
      const existing = await db.get('pastPapers', item.id).catch(() => null);
      const shouldRefresh =
        !existing || (existing.isBuiltin && (item.schemaVer || 1) > (existing.schemaVer || 1));
      if (shouldRefresh) {
        await db.put('pastPapers', {
          ...item,
          isBuiltin: true,
          createdAt: existing?.createdAt || item.createdAt || Date.now(),
        });
      }
    }
  } catch (err) {
    console.warn('[seedPastPapers]', err);
  }
}

function toList(val) {
  if (Array.isArray(val)) return val.map((s) => String(s || '').trim()).filter(Boolean);
  return String(val || '')
    .split(/\n|；|;/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function createPastPaper({
  subject = '',
  sourceType = '历年真题',
  tier = 2,
  drillAction = '',
  year = String(new Date().getFullYear()),
  region = '真题 / 练习',
  topic = '',
  title = '',
  stem = '',
  anchors = [],
  pitfalls = [],
  answer = '',
  idea = '',
  // 物理 5 模块专属字段
  modelMain = '',
  modelSupporting = [],
  freeConditions = [],
  processLines = '',
  processEvents = [],
  graphRead = '',
  toolSkeleton = [],
} = {}) {
  const cleanStem = String(stem || '').trim();
  const cleanTitle = String(title || '').trim() || cleanStem.slice(0, 26) || '未命名题目';
  const resolvedSubj = subject || inferSubjectFromText(`${cleanTitle} ${cleanStem}`);
  const inferredTopics = inferTagsFromText(`${cleanTitle} ${cleanStem}`, resolvedSubj);
  const resolvedTopic =
    String(topic || '').trim() ||
    (resolvedSubj === 'physics' ? inferPhysicsModelKey({ title: cleanTitle, ocrText: cleanStem }) : inferredTopics[0] || '综合');

  const rec = {
    id: uid('pp'),
    schemaVer: 3,
    tier: normalizeTier(tier),
    subject: resolvedSubj,
    sourceType: SOURCE_TYPES.includes(sourceType) ? sourceType : '历年真题',
    drillAction: drillAction || (resolvedSubj === 'math' ? 'math_signal' : 'model'),
    year: String(year || '').trim() || String(new Date().getFullYear()),
    region: String(region || '').trim() || '自录题库',
    topic: resolvedTopic,
    title: cleanTitle,
    stem: cleanStem,
    anchors: toList(anchors),
    pitfalls: toList(pitfalls),
    answer: String(answer || '').trim(),
    idea: String(idea || '').trim(),
    isBuiltin: false,
    createdAt: Date.now(),
  };

  if (resolvedSubj === 'physics') {
    rec.modelRole = {
      main: String(modelMain || '').trim() || resolvedTopic,
      supporting: toList(modelSupporting),
      freeConditions: toList(freeConditions),
    };
    rec.processSplit = {
      lines: String(processLines || '').trim(),
      events: toList(processEvents),
      graphRead: String(graphRead || '').trim(),
    };
    rec.toolSkeleton = toList(toolSkeleton);
  }

  await db.put('pastPapers', rec);
  return rec;
}

/**
 * 将导入的题库文档按空行或题号（如 1. / 12. / 【真题】）切分为多道单题
 */
export function splitImportedPapers(rawText, fallbackTitle = '') {
  const text = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return [];
  const blocks = text
    .split(/\n(?=(?:\d{1,2}[.、．]\s|【真题|【练习|###\s))/)
    .map((b) => b.trim())
    .filter((b) => b.length >= 10);
  if (blocks.length <= 1) {
    return [{ title: fallbackTitle || text.slice(0, 24), stem: text }];
  }
  return blocks.slice(0, 30).map((b, i) => {
    const firstLine = b.split('\n')[0].replace(/^#+\s*/, '').trim();
    return {
      title: firstLine.slice(0, 32) || `${fallbackTitle || '导入单题'} #${i + 1}`,
      stem: b,
    };
  });
}

/**
 * 把一条后台储备题映射为与 pastPapers 同构的「题面视图对象」。
 *
 * 【红线】这是**纯内存视图**，绝不写入 pastPapers / problems 任何表；
 * `isReserve: true` 恒定，调用方据此可知它不属于前台题库。
 *
 * @param {object} it reserve-bank.js 的规范化条目
 * @returns {object} 与 pastPapers 记录同构的对象（额外带 fingerprint / analysis 等）
 */
export function reserveItemToPaperView(it) {
  const fp = it.fingerprint || {};
  return {
    id: it.id,
    subject: it.subject,
    year: '',
    region: it.source || it.bookName || '后台储备题库',
    // 三阶讲义沿用 1–3 阶口径；五阶闯关另由 ladder.js 按 difficulty 分桶
    tier: Math.min(3, Math.max(1, Math.round((fp.difficulty || 3) / 1.5))),
    topic: fp.leadModel || '综合',
    title: it.title,
    stem: it.stem || '',
    modelRole: {
      main: fp.leadModel || '',
      supporting: fp.supportModels || [],
      freeConditions: fp.triggerSignals || [],
    },
    processSplit: null,
    pitfalls: fp.pitfalls || [],
    toolSkeleton: fp.tools || [],
    anchors: fp.triggerSignals || [],
    idea: fp.skeleton || '',
    answer: '',
    sourceType: RESERVE_SOURCE_TYPE,
    fingerprint: fp,
    // ---- 储备题专属 ----
    isReserve: true,
    transient: true,
    bookName: it.bookName || '',
    printedPage: it.printedPage ?? null,
    analysis: it.analysis || '',
    vectorSvg: it.vectorSvg || null,
    skeletonMissing: Boolean(it.skeletonMissing),
    missingImages: it.missingImages || 0,
    /** 已绑定并压缩入库的 MinerU 原图（webp），由 similar-card.js 渲染 */
    images: Array.isArray(it.images) ? it.images : [],
    stemImages: Array.isArray(it.stemImages) ? it.stemImages : [],
    analysisImages: Array.isArray(it.analysisImages) ? it.analysisImages : [],
    orphanImages: Array.isArray(it.orphanImages) ? it.orphanImages : [],
    knowledgePoints: fp.knowledgePoints || [],
    examOrigin: fp.examOrigin || '',
  };
}

/**
 * 根据错题或关键词，同时在「我的题库」与「后台静默题库」中检索同类题。
 *
 * 【双池四维加权（任务 1.2）】
 * 候选来自两处：
 *   ① `pastPapers` 表（内置 16 题 + 用户手动录入）；
 *   ② `bookPackages[].questionMeta` 的 687 条理科指纹储备题（排除原题本身）。
 * 统一按 similarity.js 的四维加权计算 0–100% 综合相似度 `matchPct` 及命中明细：
 *   模型重合 35% / 坑点与信号 35% / 方法与知识点 20% / 难度契合 10%。
 *
 * @param {{subject?: string|null, topic?: string, queryText?: string, fingerprint?: object|null,
 *          tier?: string|number, limit?: number, minPct?: number, boost?: object,
 *          includeReserve?: boolean, excludeIds?: Array<string>|Set<string>}} [opts]
 * @returns {Promise<Array<{paper: object, score: number, matchPct: number, dims: object,
 *          hits: string[], boosted: boolean, reasons: string[], isReserve: boolean}>>}
 */
export async function findSimilarPastPapers({
  subject = null,
  topic = '',
  queryText = '',
  fingerprint = null,
  tier = 'all',
  limit = 6,
  minPct = 1,
  boost = null,
  includeReserve = true,
  excludeIds = [],
  selfId = '',
} = {}) {
  const query = { subject, topic, queryText, fingerprint };
  const excluded = excludeIds instanceof Set ? excludeIds : new Set(excludeIds || []);
  // buildQueryFromProblem() 会带 selfId，检索时必须排除原题本身
  if (selfId) excluded.add(selfId);

  // 学科标识归一化：前台可能是中文「数学」，后台是 `math` / `math_daoshu`
  const subjKey = normalizeSubjectKey(subject);
  const filterBySubject = subjKey
    ? (p) => normalizeSubjectKey(p?.subject) === subjKey
    : () => true;

  // ---------- 池 ①：pastPapers ----------
  const all = await db.getAll('pastPapers').catch(() => []);
  let pool = subjKey ? all.filter(filterBySubject) : all;
  if (tier !== 'all' && tier !== null && tier !== undefined) {
    const tNum = normalizeTier(tier);
    pool = pool.filter((p) => normalizeTier(p.tier) === tNum);
  }

  const scored = [];
  for (const pp of pool) {
    if (pp?.id && excluded.has(pp.id)) continue;
    const s = scoreCandidate(query, pp, { boost });
    if (s.matchPct < minPct) continue;
    scored.push({
      paper: pp,
      // 【兼容】ladder.js 的 bucketByLadder() 需要 entry.item；两个形状都提供
      item: pp,
      // 兼容既有「分数越高越优先」的排序口径（0–10），真实相似度看 matchPct
      score: s.matchPct / 10,
      matchPct: s.matchPct,
      dims: s.dims,
      hits: s.hits,
      boosted: s.boosted,
      reasons: s.reasons,
      isReserve: false,
    });
  }

  // ---------- 池 ②：后台静默题库（687 条理科指纹储备题） ----------
  if (includeReserve) {
    try {
      const reserve = await getReservePool({ subject });
      for (const it of reserve) {
        if (it?.id && excluded.has(it.id)) continue;
        if (tier !== 'all' && tier !== null && tier !== undefined) {
          const view = reserveItemToPaperView(it);
          if (normalizeTier(view.tier) !== normalizeTier(tier)) continue;
        }
        const s = scoreCandidate(query, it, { boost });
        if (s.matchPct < minPct) continue;
        scored.push({
          paper: reserveItemToPaperView(it),
          item: it,
          score: s.matchPct / 10,
          matchPct: s.matchPct,
          dims: s.dims,
          hits: s.hits,
          boosted: s.boosted,
          reasons: s.reasons,
          isReserve: true,
        });
      }
    } catch (err) {
      // 【已修复】原实现引用了不存在的 subj / query 变量并被空 catch 静默吞掉，
      // 导致 687 条指纹题从未进入匹配结果；现改为显式告警，不再吞错。
      console.warn('[findSimilarPastPapers] 后台储备题库检索失败：', err);
    }
  }

  scored.sort((a, b) => b.matchPct - a.matchPct || b.score - a.score);
  return Number.isFinite(limit) && limit > 0 ? scored.slice(0, limit) : scored;
}

/**
 * 导入由 MinerU 拆解管线生成的题库包 JSON（含矢量 SVG + <300 字基因指纹）
 */
export async function importBankBundleToDb(bundle) {
  const items = Array.isArray(bundle?.items) ? bundle.items : Array.isArray(bundle) ? bundle : [];
  let importedCount = 0;
  for (const it of items) {
    const subj = it.subject || 'physics';
    const fp = it.fingerprint || {};
    const stemLines = String(it.markdown || '')
      .replace(/##\s*(?:物理基因指纹|数学基因指纹|高精度矢量重绘)[\s\S]*$/m, '')
      .split(/\n+/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('<!--') && !l.startsWith('!['));

    const rawProb = {
      meta: {
        id: it.id,
        subject: subj,
        type: it.type === 'choice' ? 'choice' : 'calculation',
        domain: it.domain || defaultDomainForSubject(subj),
        title: it.title || it.id,
        source: it.source || '',
        modules: [fp.leadModel || '综合'].filter(Boolean),
      },
      problem: {
        sentences: stemLines.map((t, i) => ({ id: `S${i + 1}`, text: t })),
        ocrText: it.markdown || '',
        visual: it.vectorSvg ? { type: 'svg', svg: it.vectorSvg } : undefined,
      },
      fingerprint: fp,
      ...(it.type === 'choice'
        ? {
            choice: {
              answer: [],
              modeling: { motherModel: fp.leadModel || '', features: fp.triggerSignals || [], laws: fp.tools || [] },
              methodSummary: { knowledge: fp.tools || [], strategy: [fp.skeleton || ''], aiPerspective: fp.pitfalls || [] },
            },
          }
        : {
            calculation: {
              modelMap: fp.leadModel ? { main: fp.leadModel, supporting: fp.supportModels || [] } : undefined,
              derivation: { steps: [{ title: '去壳骨架与破题路径', skeleton: fp.skeleton || '' }] },
              pitfallSummary: fp.pitfalls || [],
            },
          }),
    };
    const norm = normalizeProblem(rawProb);
    const data = norm.ok ? { ...norm.data, fingerprint: fp } : rawProb;
    if (it.vectorSvg && data.problem) {
      data.problem.visual = { type: 'svg', svg: it.vectorSvg };
    }
    await db.saveProblem(data, { ocrText: it.markdown || '', isReserve: true });
    importedCount += 1;
  }
  return importedCount;
}

export async function loadBundledPilotBank() {
  for (const url of ['./assets/bank/pilot_bank_bundle.json', './src/data/pilot_bank_bundle.json']) {
    try {
      const resp = await fetch(url, { cache: 'no-store' });
      if (resp.ok) {
        const bundle = await resp.json();
        return importBankBundleToDb(bundle);
      }
    } catch { /* try next */ }
  }
  throw new Error('未找到 pilot_bank_bundle.json');
}

/**
 * 从一道错题记录抽取检索特征，一键匹配「我的题库 + 后台静默题库」同类题。
 *
 * @param {object} problemData 题目 data（problems 表记录的 .data）
 * @returns {{subject: string, topic: string, fingerprint: object|null, queryText: string,
 *            selfId: string, knowledgePoints: string[]}}
 *   `selfId` 用于检索时排除原题本身；`knowledgePoints` 供四维打分的方法/知识点维度使用。
 */
export function buildQueryFromProblem(problemData) {
  const meta = problemData?.meta || {};
  const subject = inferSubject(problemData);
  const topic =
    subject === 'physics' ? inferPhysicsModelKey({ data: problemData }) : (meta.modules || [])[0] || '';
  const mb = problemData?.mathBook;
  const fp = problemData?.fingerprint;
  // 知识点三路兜底：指纹 → mathBook → 选择题方法总结
  const knowledgePoints = [
    ...(Array.isArray(fp?.knowledgePoints) ? fp.knowledgePoints : []),
    ...(Array.isArray(mb?.knowledgePoints) ? mb.knowledgePoints : []),
    ...(Array.isArray(problemData?.choice?.methodSummary?.knowledge) ? problemData.choice.methodSummary.knowledge : []),
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  const parts = [
    meta.title || '',
    ...(meta.modules || []),
    ...knowledgePoints,
    ...(mb?.anchors || []).map((a) => `${a.cue} ${a.translation}`),
    ...(mb?.pitfalls || []),
    ...(fp?.triggerSignals || []),
    ...(fp?.pitfalls || []),
    fp?.leadModel || '',
    fp?.skeleton || '',
    ...(problemData?.calculation?.pitfallSummary || []),
    ...(problemData?.choice?.modeling?.features || []),
    problemData?.choice?.modeling?.motherModel || '',
  ];
  return {
    subject,
    topic,
    fingerprint: fp || null,
    queryText: parts.filter(Boolean).join(' '),
    selfId: meta.id || problemData?.id || '',
    knowledgePoints: [...new Set(knowledgePoints)],
  };
}
