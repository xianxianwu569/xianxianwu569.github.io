/**
 * 「我的题库」核心引擎（单题入库：历年真题 / 同步练习 / 教辅精选）：
 * - 内置高频高考真题种子灌库（内置版本升级时自动刷新结构，绝不覆盖用户自定义新增）
 * - 物理题按《高考物理应试工程手册》结构（主角/配角模型 + 白赚条件 + 审题切分/事件点 + 工具骨架 + 高频陷阱）
 * - 数学题按《数学解题大法》结构（触发信号 + 核心坑点 + 破题思路 + 参考答案）
 * - 支持按学科隔离 + 模型/信号/坑点匹配同类题，并提供物理模型权重诊断表
 */
import { db } from './db.js';
import { uid } from './dom.js';
import { inferSubject, normalizeProblem, defaultDomainForSubject } from './schema.js';
import { inferSubjectFromText, inferTagsFromText } from './boards.js';

export const SOURCE_TYPES = ['历年真题', '同步练习', '教辅精选'];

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

export async function savePastPaperToWrongBank(paper) {
  const subj = paper?.subject || inferSubjectFromText(`${paper?.title || ''} ${paper?.stem || ''}`);
  const tierMeta = getTierMeta(paper?.tier);
  const rawProb = {
    meta: {
      subject: subj,
      type: 'calculation',
      domain: defaultDomainForSubject(subj),
      title: paper.title || '同类训练错题',
      source: `${paper.year || ''} ${paper.region || ''} · ${tierMeta.short}`.trim(),
      modules: [paper.topic || '综合'],
    },
    problem: {
      sentences: String(paper.stem || '')
        .split(/\n+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t, i) => ({ id: `S${i + 1}`, text: t })),
      subQuestions: [{ id: 'Q1', text: '请独立完成审题拆解与作答，再核对参考思路。' }],
      ocrText: paper.stem || '',
    },
    calculation: {
      modelMap: paper.modelRole?.main ? { main: paper.modelRole.main } : undefined,
      derivation: {
        steps: (paper.toolSkeleton && paper.toolSkeleton.length
          ? paper.toolSkeleton
          : [paper.idea || paper.answer || '结合同类题参考思路整理关键步骤']
        ).map((sk, idx) => ({ title: `关键步骤 ${idx + 1}`, skeleton: sk })),
      },
      pitfallSummary: paper.pitfalls || [],
    },
  };
  const norm = normalizeProblem(rawProb);
  const data = norm.ok ? norm.data : rawProb;
  return db.saveProblem(data, { ocrText: paper.stem || '' });
}

export const DRILL_ACTIONS = [
  { key: 'model', label: '找模型（主角+配角）', subject: 'physics', tip: '20 秒内只说出主角模型、接口配角及认出模型白赚的默认条件，不计算！' },
  { key: 'split', label: '切过程（找事件点）', subject: 'physics', tip: '只列事件点清单（受力突变/速度突变/临界「恰好」）并判断是否画两条并行过程线！' },
  { key: 'tool', label: '选工具（设问倒推）', subject: 'physics', tip: '不列方程！只根据设问走决策树，说出每一段用哪一条主定律（一段一定律）！' },
  { key: 'graph', label: '读图像（斜率/面积/截距）', subject: 'physics', tip: '不看题干数字！先写出横纵轴单位、斜率意义、面积意义、截距与折点！' },
  { key: 'math_signal', label: '数学找触发信号', subject: 'math', tip: '60 秒裸题只说「看到哪个信号词 → 调用哪把工具刀 + 避开哪个坑点」，不动笔硬算！' },
];

/**
 * 源自《高考物理应试工程手册》十三年 428 道计算题主角权重表
 */
export const PHYS_MODEL_CATALOG = [
  { key: '导轨棒与线框', rank: 1, share: '18%', tier: 'TOP4 核心主角', keywords: ['导轨', '导体棒', '线框', '安培力', '电磁感应', '焦耳热', '切割'] },
  { key: '磁场圆周与动态圆', rank: 2, share: '17%', tier: 'TOP4 核心主角', keywords: ['磁场', '洛伦兹', '动态圆', '圆心', '磁聚焦', '偏转角', '回旋', '质谱'] },
  { key: '碰撞', rank: 3, share: '11%', tier: 'TOP4 核心主角', keywords: ['碰撞', '弹性碰', '非弹性', '共速', '反冲', '爆炸'] },
  { key: '电场偏转', rank: 4, share: '8%', tier: 'TOP4 核心主角', keywords: ['电场偏转', '类平抛', '加速电场', '速度选择器', '示波器'] },
  { key: '气体与热学', rank: 5, share: '6%', tier: 'TOP7 高性价比', keywords: ['气体', '热学', '液柱', '活塞', '气缸', '压强', '玻意耳', '查理', '等温', '等容', '热力学'] },
  { key: '板块相对滑动', rank: 6, share: '5%', tier: 'TOP7 高频压轴', keywords: ['木板', '板块', '长板', '滑块', '相对滑动', '最小板长', '不滑出'] },
  { key: '竖直面圆周', rank: 7, share: '4%', tier: '高频接口卡', keywords: ['圆周', '圆弧轨道', '最高点', '最低点', '轻绳', '轻杆', '向心力', '单摆'] },
  { key: '斜面滑块', rank: 8, share: '4%', tier: '高频接口卡', keywords: ['斜面', '倾角', '自锁', '上滑', '下滑'] },
  { key: '平抛类抛体', rank: 9, share: '3%', tier: '高频接口卡', keywords: ['平抛', '斜抛', '落点', '抛出'] },
  { key: '弹簧与振动', rank: 10, share: '3%', tier: '高频接口卡', keywords: ['弹簧', '胡克', '弹性势能', '简谐', '振子'] },
  { key: '传送带与连接体', rank: 11, share: '2%', tier: '配角小卡', keywords: ['传送带', '滑轮', '连接体'] },
  { key: '实验与图像', rank: 12, share: '横切面', tier: '必拿专项', keywords: ['实验', '游标卡尺', '螺旋测微器', '纸带', '光电门', '伏安', '内阻', '欧姆表', '图像'] },
];

export function inferPhysicsModelKey(rec) {
  const meta = rec?.data?.meta || rec?.meta || rec || {};
  const explicitMain = rec?.data?.calculation?.modelMap?.main || rec?.data?.choice?.modeling?.motherModel || '';
  if (explicitMain) {
    for (const item of PHYS_MODEL_CATALOG) {
      if (explicitMain.includes(item.key) || item.keywords.some((kw) => explicitMain.includes(kw))) return item.key;
    }
  }
  const mods = Array.isArray(meta.modules) ? meta.modules.join(' ') : '';
  const txt = `${meta.title || ''} ${mods} ${rec?.ocrText || ''} ${rec?.topic || ''}`;
  for (const item of PHYS_MODEL_CATALOG) {
    if (item.keywords.some((kw) => txt.includes(kw))) return item.key;
  }
  return '其他 / 无模型题';
}

export function getPhysicsModelMeta(key) {
  return PHYS_MODEL_CATALOG.find((m) => m.key === key) || { key, rank: 99, share: '—', tier: '综合/无模型' };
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

function stripTex(str) {
  return String(str || '')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$[^$]*\$/g, ' ')
    .replace(/\\[a-zA-Z]+/g, ' ');
}

function bigrams(str) {
  const clean = stripTex(str).replace(/[\s\p{P}$\\{}^_=+*/<>|~`'"]+/gu, '');
  const grams = new Set();
  for (let i = 0; i < clean.length - 1; i++) grams.add(clean.slice(i, i + 2));
  return grams;
}

/**
 * 根据错题或关键词，在「我的题库」中检索「同类模型 / 同信号 / 同坑点」单题
 */
export async function findSimilarPastPapers({ subject = null, topic = '', queryText = '', tier = 'all', limit = 6 } = {}) {
  const all = await db.getAll('pastPapers').catch(() => []);
  let pool = subject && subject !== 'all' ? all.filter((p) => p.subject === subject) : all;
  if (tier !== 'all' && tier !== null && tier !== undefined) {
    const tNum = normalizeTier(tier);
    pool = pool.filter((p) => normalizeTier(p.tier) === tNum);
  }
  if (!pool.length) return [];

  const cleanQuery = stripTex(queryText);
  const qTopics = new Set([topic, ...inferTagsFromText(cleanQuery, subject)].filter(Boolean));
  if (subject === 'physics') {
    const pm = inferPhysicsModelKey({ title: queryText, topic });
    if (pm && !pm.startsWith('其他')) qTopics.add(pm);
  }
  const qTerms = cleanQuery
    .split(/[\s,，。、；;：:！？!?（）()【】\[\]→·]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && !/^\d+$/.test(s));
  const qGrams = bigrams(`${topic} ${cleanQuery}`);

  const scored = [];
  for (const pp of pool) {
    const reasons = [];
    let score = 0;

    if (pp.topic && qTopics.has(pp.topic)) {
      score += 4.2;
      reasons.push(pp.subject === 'physics' ? `同模型：${pp.topic}` : `同专题：${pp.topic}`);
    }

    const modelText = pp.modelRole
      ? `${pp.modelRole.main || ''} ${(pp.modelRole.supporting || []).join(' ')} ${(pp.modelRole.freeConditions || []).join(' ')}`
      : '';
    const processText = pp.processSplit
      ? `${pp.processSplit.lines || ''} ${(pp.processSplit.events || []).join(' ')} ${pp.processSplit.graphRead || ''}`
      : '';
    const anchorText = stripTex(`${(pp.anchors || []).join(' ')} ${modelText} ${processText}`);
    const pitText = stripTex((pp.pitfalls || []).join(' '));
    const fullText = stripTex(`${pp.title} ${pp.stem} ${anchorText} ${pitText} ${(pp.toolSkeleton || []).join(' ')}`);

    const anchorHits = qTerms.filter((w) => anchorText.includes(w));
    if (anchorHits.length) {
      score += anchorHits.length * 2.4;
      reasons.push(
        pp.subject === 'physics'
          ? `同模型/条件：${anchorHits.slice(0, 2).join(' / ')}`
          : `同信号：${anchorHits.slice(0, 2).join(' / ')}`
      );
    }

    const pitHits = qTerms.filter((w) => pitText.includes(w));
    if (pitHits.length) {
      score += pitHits.length * 2.4;
      reasons.push(`同坑点：${pitHits.slice(0, 2).join(' / ')}`);
    }

    const bodyHits = qTerms.filter((w) => fullText.includes(w)).length;
    score += bodyHits * 0.9;

    if (qGrams.size) {
      const pg = bigrams(fullText);
      let overlap = 0;
      for (const g of qGrams) if (pg.has(g)) overlap++;
      score += Math.min((overlap / Math.max(3, Math.min(qGrams.size, 8))) * 3, 3.5);
    }

    if (score >= 1.2) {
      scored.push({
        paper: pp,
        score,
        reasons: Array.from(new Set(reasons)).slice(0, 3),
      });
    }
  }

  // 同时纳入用户已导入「我的题库」的带基因指纹单题（40% 模型 + 35% 坑点/信号 + 15% 工具 + 10% 难度）
  try {
    const imported = (await db.getAll('problems').catch(() => []))
      .filter((r) => r?.data?.fingerprint && inferSubject(r) === subj);
    const qFp = query?.fingerprint || null;
    for (const rec of imported) {
      const fp = rec.data.fingerprint;
      let hScore = 0;
      const hReasons = [];
      if (qFp) {
        if (fp.leadModel && fp.leadModel === qFp.leadModel) { hScore += 30; hReasons.push(`同主角模型：${fp.leadModel}`); }
        if ((fp.supportModels || []).some((m) => m === qFp.leadModel || (qFp.supportModels || []).includes(m))) {
          hScore += 10;
          hReasons.push('含共同配角接口');
        }
        const pitHit = (fp.pitfalls || []).some((p) => (qFp.pitfalls || []).some((qp) => p.includes(qp.slice(0, 4)) || qp.includes(p.slice(0, 4))));
        if (pitHit) { hScore += 25; hReasons.push(`同坑点：${fp.pitfalls[0]}`); }
        const sigHit = (fp.triggerSignals || []).some((s) => (qFp.triggerSignals || []).includes(s));
        if (sigHit) { hScore += 10; hReasons.push('同触发信号'); }
        const toolHit = (fp.tools || []).some((t) => (qFp.tools || []).includes(t));
        if (toolHit) { hScore += 10; hReasons.push(`同工具：${fp.tools[0]}`); }
        if (Math.abs((fp.difficulty || 3) - (qFp.difficulty || 3)) <= 1) hScore += 10;
      } else {
        const hay = stripTex(`${rec.title} ${fp.leadModel} ${fp.subPattern || ''} ${(fp.pitfalls || []).join(' ')} ${(fp.triggerSignals || []).join(' ')} ${fp.skeleton || ''}`);
        const hits = qTerms.filter((w) => hay.includes(w));
        hScore = hits.length * 14 + (fp.leadModel && query?.topic && fp.leadModel.includes(query.topic) ? 30 : 0);
        if (hits.length) hReasons.push(`命中基因：${hits.slice(0, 2).join(' / ')}`);
      }
      if (hScore > 0) {
        const roleTag = qFp && fp.leadModel === qFp.leadModel
          ? ((fp.difficulty || 3) > (qFp.difficulty || 3) ? '🚀 进阶变式' : '🎯 同坑巩固')
          : '🎭 换皮迁移';
        scored.push({
          paper: {
            id: rec.id,
            subject: subj,
            year: '',
            region: rec.data?.meta?.source || '导入题库',
            tier: Math.min(3, Math.max(1, Math.round((fp.difficulty || 3) / 1.5))),
            topic: fp.leadModel,
            title: rec.title,
            stem: (rec.data?.problem?.sentences || []).map((s) => s.text).join('\n'),
            modelRole: { main: fp.leadModel, supporting: fp.supportModels || [], freeConditions: fp.triggerSignals || [] },
            pitfalls: fp.pitfalls || [],
            toolSkeleton: fp.tools || [],
            anchors: fp.triggerSignals || [],
            idea: fp.skeleton || '',
            fingerprint: fp,
          },
          score: hScore / 8,
          matchPct: Math.min(99, Math.round(hScore)),
          variantRole: roleTag,
          reasons: [roleTag, ...hReasons].slice(0, 3),
        });
      }
    }
  } catch { /* ignore */ }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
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
 * 从一道错题记录抽取检索特征，一键匹配「我的题库」同类题
 */
export function buildQueryFromProblem(problemData) {
  const meta = problemData?.meta || {};
  const subject = inferSubject(problemData);
  const topic =
    subject === 'physics' ? inferPhysicsModelKey({ data: problemData }) : (meta.modules || [])[0] || '';
  const mb = problemData?.mathBook;
  const fp = problemData?.fingerprint;
  const parts = [
    meta.title || '',
    ...(meta.modules || []),
    ...(mb?.knowledgePoints || []),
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
  return { subject, topic, fingerprint: fp || null, queryText: parts.filter(Boolean).join(' ') };
}
