/**
 * V1.5 经典母题分步解剖、模型树过滤与返回上下文精准恢复引擎（纯函数 + sessionStorage 兼容）
 *
 * 三步解剖结构：
 * ① 条件翻译（题干高亮关键词 → 展开隐含方程与物理/数学翻译）
 * ② 过程切片（竖向时间轴逐阶段推演与临界转折点）
 * ③ 一题多解与下方变式错题关联
 */
import { normalizeMistakeCard } from './mistake-card.js';
import { stripLeadingQuestionIndex } from './dom.js';

export const BANK_RETURN_CTX_KEY = 'bojian_bank_return_ctx_v1';

function resolveSessionStorage(storage) {
  if (storage) return storage;
  if (typeof sessionStorage !== 'undefined') return sessionStorage;
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

export function saveBankReturnContext(ctx = {}, storage) {
  const store = resolveSessionStorage(storage);
  const payload = {
    subject: String(ctx.subject || 'all'),
    selectedModel: String(ctx.selectedModel || '__ALL__'),
    status: String(ctx.status || 'active'),
    onlyWithProblems: ctx.onlyWithProblems !== false,
    scrollY: Math.max(0, Math.round(Number(ctx.scrollY) || 0)),
    view: String(ctx.view || 'bank'),
    savedAt: Date.now(),
  };
  if (store) {
    try {
      store.setItem(BANK_RETURN_CTX_KEY, JSON.stringify(payload));
    } catch { /* ignore */ }
  }
  return payload;
}

export function loadBankReturnContext(storage) {
  const store = resolveSessionStorage(storage);
  if (!store) return null;
  try {
    const parsed = JSON.parse(store.getItem(BANK_RETURN_CTX_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      subject: String(parsed.subject || 'all'),
      selectedModel: String(parsed.selectedModel || '__ALL__'),
      status: String(parsed.status || 'active'),
      onlyWithProblems: parsed.onlyWithProblems !== false,
      scrollY: Math.max(0, Math.round(Number(parsed.scrollY) || 0)),
      view: String(parsed.view || 'bank'),
      savedAt: Number(parsed.savedAt) || 0,
    };
  } catch {
    return null;
  }
}

export function buildBankReturnHref(ctx = null) {
  const params = new URLSearchParams();
  if (ctx?.view === 'stats') {
    params.set('view', 'stats');
    return `#/library/bank?${params.toString()}`;
  }
  if (ctx?.subject && ctx.subject !== 'all') params.set('subject', ctx.subject);
  if (ctx?.selectedModel && ctx.selectedModel !== '__ALL__') params.set('model', ctx.selectedModel);
  if (ctx?.status && ctx.status !== 'active') params.set('status', ctx.status);
  params.set('restore', '1');
  const q = params.toString();
  return q ? `#/library/bank?${q}` : '#/library/bank';
}

/**
 * 过滤两级模型树：当 onlyWithProblems 为 true（默认）时隐藏 0 题空模型与空一级大类。
 */
export function filterModelTree(tree = [], { onlyWithProblems = true, selectedModel = '__ALL__' } = {}) {
  const list = Array.isArray(tree) ? tree : [];
  if (!onlyWithProblems) {
    return list.map((grp) => ({
      ...grp,
      totalLead: (grp.nodes || []).reduce((a, n) => a + (n.leadCount || 0), 0),
      totalSupport: (grp.nodes || []).reduce((a, n) => a + (n.supportCount || 0), 0),
    }));
  }
  const out = [];
  for (const grp of list) {
    const visibleNodes = (grp.nodes || []).filter(
      (n) => (n.leadCount || 0) > 0 || (n.supportCount || 0) > 0 || n.model === selectedModel
    );
    if (!visibleNodes.length) continue;
    out.push({
      ...grp,
      nodes: visibleNodes,
      totalLead: visibleNodes.reduce((a, n) => a + (n.leadCount || 0), 0),
      totalSupport: visibleNodes.reduce((a, n) => a + (n.supportCount || 0), 0),
    });
  }
  return out;
}

/**
 * 查找指定模型（或全部视图下）已置顶的经典母题。
 */
export function findClassicMasterForModel(problems = [], modelName = '__ALL__', { subject = 'all' } = {}) {
  const fg = (Array.isArray(problems) ? problems : []).filter((p) => p && p.isReserve !== true);
  const candidates = [];
  for (const rec of fg) {
    const card = normalizeMistakeCard(rec);
    if (subject !== 'all' && card.subject !== subject) continue;
    if (!card.isClassicMaster) continue;
    if (modelName && modelName !== '__ALL__' && card.leadModel !== modelName) continue;
    candidates.push({ rec, card });
  }
  candidates.sort((a, b) => (b.rec.updatedAt || b.rec.createdAt || 0) - (a.rec.updatedAt || a.rec.createdAt || 0));
  return candidates[0] || null;
}

/**
 * 查找与母题同属一个主角模型的变式错题列表（用于三步解剖第 ③ 步下方关联）。
 */
export function findVariantMistakesForMaster(problems = [], masterRec) {
  if (!masterRec) return [];
  const masterCard = normalizeMistakeCard(masterRec);
  return (Array.isArray(problems) ? problems : [])
    .filter((p) => p && p.isReserve !== true && p.id !== masterRec.id)
    .map((rec) => ({ rec, card: normalizeMistakeCard(rec) }))
    .filter((x) => x.card.leadModel === masterCard.leadModel);
}

const IMPLICIT_CUE_DICT = [
  { re: /恰好不滑出|恰好到达|恰好通过|恰好脱离/, cond: '临界极值条件：到达边界瞬间速度/弹力取临界值', eq: '$v_{\\text{相}} = 0$ 或 $N = 0$' },
  { re: /光滑(?:水平面|斜面|轨道|圆弧)?/, cond: '无摩擦阻力介入，接触面仅有法向弹力', eq: '$f = 0$，优先检验机械能守恒或动量守恒' },
  { re: /缓慢(?:移动|拉动|压缩|释放)/, cond: '准静态平衡过程，任意时刻合外力近似为零', eq: '$\\sum F = 0$，$\\Delta E_k \\approx 0$' },
  { re: /匀速(?:传送带|运动|上升|下落)/, cond: '速度恒定（合力为零），注意共速前后摩擦力突变', eq: '$a = 0$，共速后重判静摩擦与滑动摩擦' },
  { re: /恒成立|存在.*使/, cond: '转化为参变分离或函数最值（极值点）判定', eq: '$a \\ge f(x)_{\\max}$ 或 $a \\le f(x)_{\\min}$' },
  { re: /切线|公切线/, cond: '切点处函数值与导数值双相等', eq: "$f(x_0) = y_0$ 且 $f'(x_0) = k$" },
  { re: /极值点|单调递增|单调递减/, cond: '求导确定导函数零点并分区间讨论符号', eq: "$f'(x) \\ge 0$ 或 $f'(x) = 0$（两侧变号）" },
];

/**
 * 规范化母题与错题文本中的 Markdown 引用符号、HTML 注释与数学定界符，确保 KaTeX 渲染器 100% 识别：
 * - 清除 `<!--第X页-->` 等 HTML 注释与行首 `> ` 引用符；
 * - 将 `\(...\)` / `\[...\]` 转为 `$...$` / `$$...$$`。
 */
export function normalizeMasterRichText(rawText) {
  let s = String(rawText ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s*>\s?/gm, '')
    .trim();
  if (!s) return '';
  s = s.replace(/\\\[([\s\S]*?)\\\]/g, (_, inner) => `$$${inner.trim()}$$`);
  s = s.replace(/\\\(([\s\S]*?)\\\)/g, (_, inner) => `$${inner.trim()}$`);
  return s;
}

/**
 * 清洗题库/原书原始答案与解析：
 * - 剥离 `<!--第X页-->` 等 HTML 注释；
 * - 剥离行首多余 Markdown 引用符号 `> `；
 * - 剥离可能残留的原始 Markdown 图片占位符 `![](...)`（图片已独立在图集渲染）；
 * - 规范化数学定界符，确保 KaTeX 完整渲染所有 `$...$` 与 `$$...$$`。
 */
export function cleanOriginalAnalysisText(rawText) {
  const s = String(rawText ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return normalizeMasterRichText(s);
}

function normalizeAnswerImages(list) {
  const arr = Array.isArray(list) ? list : [];
  const out = [];
  const seen = new Set();
  for (const im of arr) {
    if (!im) continue;
    const obj = typeof im === 'string'
      ? { src: im.trim(), name: '原书解析图' }
      : {
          src: String(im.src || '').trim(),
          imgId: String(im.imgId || im.id || '').trim(),
          name: String(im.name || '原始答案图').trim(),
        };
    const key = obj.src || obj.imgId;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(obj);
  }
  return out;
}

function normStemHead(str) {
  return String(str || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/[\s，。；：、（）()【】\[\]$\\]/g, '')
    .toLowerCase()
    .slice(0, 28);
}

/**
 * 从错题/母题记录中提取并清洗「原书完整解析 / 原始答案」（支持离线只读回查 reservePool 补齐老入库题）。
 */
export function extractOriginalAnswer(rec, reservePool = null) {
  const data = rec?.data || {};
  const ext = rec?.mistakeCardExt || data?.mistakeCardExt || {};
  const bankId = String(ext.sourceBankId || rec?.sourceBankId || '').trim();
  const sourceLabel = String(data?.meta?.source || rec?.source || '').replace(/^\s*>\s*/, '').trim();

  let rawText = [
    ext.originalAnalysis,
    rec?.originalAnalysis,
    data?.problem?.originalAnalysis,
    data?.calculation?.analysis,
    data?.choice?.analysis,
    rec?.analysis,
    rec?.answer,
  ].find((v) => String(v || '').trim()) || '';

  let images = normalizeAnswerImages([
    ...(Array.isArray(ext.originalAnalysisImages) ? ext.originalAnalysisImages : []),
    ...(Array.isArray(rec?.originalAnalysisImages) ? rec.originalAnalysisImages : []),
    ...(Array.isArray(rec?.analysisImages) ? rec.analysisImages : []),
    ...(Array.isArray(data?.problem?.analysisImages) ? data.problem.analysisImages : []),
  ]);

  let fromReserveFallback = false;
  let matchedBankId = bankId;

  if ((!String(rawText).trim() || !images.length) && Array.isArray(reservePool) && reservePool.length) {
    let hit = null;
    if (bankId) {
      hit = reservePool.find((it) => it && it.id === bankId) || null;
    }
    if (!hit && sourceLabel) {
      hit = reservePool.find((it) => {
        if (!it) return false;
        const label = [it.bookName || '', it.printedPage ? `P${it.printedPage}` : '', it.qKey ? `第${it.qKey}题` : ''].filter(Boolean).join(' · ');
        return label && (sourceLabel === label || sourceLabel.includes(label) || (it.bookName && it.printedPage && sourceLabel.includes(it.bookName) && sourceLabel.includes(`P${it.printedPage}`) && (!it.qKey || sourceLabel.includes(String(it.qKey)))));
      }) || null;
    }
    if (!hit) {
      const stemHead = normStemHead(extractStemText(rec));
      if (stemHead.length >= 16) {
        hit = reservePool.find((it) => it?.stem && normStemHead(it.stem) === stemHead) || null;
      }
    }
    if (hit) {
      fromReserveFallback = true;
      if (!matchedBankId && hit.id) matchedBankId = hit.id;
      if (!String(rawText).trim() && (hit.analysis || hit.answer)) {
        rawText = [hit.analysis, hit.answer].filter((x) => String(x || '').trim()).join('\n\n');
      }
      if (Array.isArray(hit.analysisImages) && hit.analysisImages.length) {
        images = normalizeAnswerImages([...images, ...hit.analysisImages]);
      }
    }
  }

  const text = cleanOriginalAnalysisText(rawText);
  return {
    text,
    images,
    sourceLabel,
    bankId: matchedBankId,
    fromReserveFallback,
    hasContent: Boolean(text || images.length),
  };
}

/**
 * 从原始题干中分离并清洗 Markdown 引用出处行（如 `> 出处：2024模拟卷`）与纯净题干正文。
 */
export function parseMasterStemAndSource(rawStem, fallbackSource = '') {
  const cleanedRaw = String(rawStem ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  const lines = cleanedRaw ? cleanedRaw.split('\n') : [];
  const sourceParts = [];
  const bodyLines = [];
  let inLead = true;

  for (const rawLine of lines) {
    const ln = rawLine.trim();
    if (!ln) {
      if (!inLead && bodyLines.length) bodyLines.push('');
      continue;
    }
    const quoteMatch = ln.match(/^>\s*(.*)$/);
    if (inLead && quoteMatch) {
      const inner = quoteMatch[1].trim();
      const srcHit = inner.match(/^(?:出处|来源)\s*[:：]\s*(.+)$/);
      if (srcHit) {
        sourceParts.push(srcHit[1].trim());
        continue;
      }
      if (inner.length <= 48 && /(?:卷|模拟|联考|真题|高考|模考|P\d+|第\s*\d+\s*页|选自|改编|《)/.test(inner)) {
        sourceParts.push(inner);
        continue;
      }
      // 非出处的引用正文行，去掉 `> ` 前缀后归入题干正文
      inLead = false;
      if (inner) bodyLines.push(inner);
      continue;
    }
    if (inLead) {
      const plainSrc = ln.match(/^(?:出处|来源)\s*[:：]\s*(.+)$/);
      if (plainSrc) {
        sourceParts.push(plainSrc[1].trim());
        continue;
      }
    }
    inLead = false;
    bodyLines.push(quoteMatch ? quoteMatch[1].trim() : ln);
  }

  const joinedBody = bodyLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const stem = normalizeMasterRichText(stripLeadingQuestionIndex(joinedBody));
  const cleanFallback = String(fallbackSource || '').replace(/^\s*>\s*/, '').replace(/^(?:出处|来源)\s*[:：]\s*/, '').trim();
  const sourceLine = sourceParts.join(' · ').trim() || cleanFallback;

  return { sourceLine, stem };
}

export function extractStemText(rec) {
  const data = rec?.data || {};
  const sents = data?.problem?.sentences || [];
  let raw = '';
  if (sents.length) {
    raw = sents.map((s) => s.text || '').join('\n');
  } else {
    raw = String(data?.problem?.ocrText || rec?.ocrText || rec?.stem || rec?.title || '').trim();
  }
  return parseMasterStemAndSource(raw, data?.meta?.source || rec?.source || '').stem;
}

function normalizeMatchBasis(str) {
  return String(str || '')
    .replace(/\$/g, '')
    .replace(/\\mathrm\{([^}]+)\}/g, '$1')
    .replace(/\\(?:left|right|text|displaystyle)/g, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/** 判断某触发词/条件是否真实属于当前题干（严防同模型下其他题目的全局触发词串入本题） */
export function isPhraseGroundedInStem(phrase, stem) {
  const p = String(phrase || '').trim();
  const s = String(stem || '').trim();
  if (!p || !s) return false;
  if (s.includes(p)) return true;
  const np = normalizeMatchBasis(p);
  const ns = normalizeMatchBasis(s);
  return np.length >= 2 && ns.includes(np);
}

/**
 * 从错题记录构建「经典母题 · 三步解剖」数据（严格按当前 problemId 绑定，杜绝跨题串数据）：
 * ① 条件翻译：优先读绑定当前 problemId 的已存记录；无已存记录时仅匹配真实存在于本题题干的触发信号/隐含词，无则诚实返回空数组引导用户补充或 AI 拆解；
 * ② 过程切片：竖向时间轴逐阶段推演与临界转折；
 * ③ 一题多解：常规通法 vs 巧解/转换视角。
 */
export function buildMasterAnatomyData(rec) {
  const problemId = String(rec?.id || rec?.data?.meta?.id || '').trim();
  const card = normalizeMistakeCard(rec);
  const rawSaved = card.masterAnatomy && typeof card.masterAnatomy === 'object' ? card.masterAnatomy : null;
  // 严格按 problemId 校验：若保存的 masterAnatomy 归属其他题目 ID，直接丢弃防串题！
  const saved = rawSaved && (!rawSaved.problemId || !problemId || rawSaved.problemId === problemId) ? rawSaved : {};
  const data = rec?.data || {};
  const sents = data?.problem?.sentences || [];
  const rawStem = sents.length
    ? sents.map((s) => s.text || '').join('\n')
    : String(data?.problem?.ocrText || rec?.ocrText || rec?.stem || rec?.title || '').trim();
  const { sourceLine, stem } = parseMasterStemAndSource(rawStem, data?.meta?.source || rec?.source || '');

  // ① 条件翻译（严格绑定当前 problemId + 题干真实性校验）
  let translations = [];
  if (Array.isArray(saved.translations) && saved.translations.length) {
    translations = saved.translations
      .filter((tr) => tr && typeof tr === 'object' && String(tr.phrase || '').trim())
      .filter((tr) => {
        // 若单条显式带了其他题目的 problemId，严格剔除
        if (tr.problemId && problemId && tr.problemId !== problemId) return false;
        // 若未带 problemId（历史遗留数据）且包含特定函数式却不在本题题干中，视为串题脏数据剔除
        if (!tr.problemId && !saved.problemId && /(?:e\^|sin|cos|tan|ln|log|f\(x\)|g\(x\))/i.test(tr.phrase) && !isPhraseGroundedInStem(tr.phrase, stem)) {
          return false;
        }
        return true;
      })
      .map((tr, i) => ({
        id: tr.id || `tr-${i + 1}`,
        problemId: problemId || tr.problemId || '',
        phrase: normalizeMasterRichText(tr.phrase),
        implicitCondition: normalizeMasterRichText(tr.implicitCondition || ''),
        equation: normalizeMasterRichText(tr.equation || ''),
      }));
  }

  if (!translations.length && stem) {
    const used = new Set();
    // 仅采纳真实出现在「本题题干」且匹配真实标准隐含条件词典的关键词；严禁用标签词假填充
    for (const cue of IMPLICIT_CUE_DICT) {
      const m = stem.match(cue.re);
      if (m && !used.has(m[0])) {
        used.add(m[0]);
        translations.push({
          id: `tr-${translations.length + 1}`,
          problemId,
          phrase: m[0],
          implicitCondition: cue.cond,
          equation: cue.eq,
        });
      }
      if (translations.length >= 5) break;
    }
    // 严禁把模型标签词/空话自动填入条件翻译；无数据时保持空数组
  }

  // ② 过程切片（仅采纳真实已存或真实推演步骤，严禁编造模板假数据）
  let slices = Array.isArray(saved.slices) && saved.slices.length
    ? saved.slices
        .filter((sl) => sl && !isPlaceholderTagFiller(sl.lawOrMethod || sl.stageTitle, card.leadModel))
        .map((sl, i) => ({
          id: sl.id || `sl-${i + 1}`,
          stageTitle: normalizeMasterRichText(sl.stageTitle || `阶段 ${i + 1}`),
          condition: normalizeMasterRichText(sl.condition || ''),
          lawOrMethod: normalizeMasterRichText(sl.lawOrMethod || ''),
          turningPoint: normalizeMasterRichText(sl.turningPoint || ''),
        }))
    : [];
  if (!slices.length) {
    const rawSteps = (card.relaySteps || []).filter((st) => !isPlaceholderTagFiller(st, card.leadModel));
    const derivSteps = rawSteps.length
      ? rawSteps
      : (data?.calculation?.derivation?.steps || [])
          .map((st) => st.skeleton || st.title)
          .filter((st) => st && !isPlaceholderTagFiller(st, card.leadModel));
    if (derivSteps.length) {
      slices = derivSteps.map((st, idx) => ({
        id: `sl-${idx + 1}`,
        stageTitle: `阶段 ${idx + 1}`,
        condition: '',
        lawOrMethod: normalizeMasterRichText(st),
        turningPoint: '',
      }));
    }
  }

  // ③ 一题多解（仅采纳真实已存解法，严禁再自动捏造「通法·标签名标准主线」假数据）
  const solutions = Array.isArray(saved.solutions) && saved.solutions.length
    ? saved.solutions
        .filter((sol) => sol && !isPlaceholderTagFiller(sol.keyIdea || sol.methodName, card.leadModel))
        .map((sol, i) => ({
          id: sol.id || `sol-${i + 1}`,
          methodName: normalizeMasterRichText(sol.methodName || `解法 ${i + 1}`),
          keyIdea: normalizeMasterRichText(sol.keyIdea || ''),
          pros: normalizeMasterRichText(sol.pros || ''),
        }))
    : [];

  return {
    problemId,
    sourceLine,
    stem,
    translations,
    slices,
    solutions,
  };
}

/* ==================== 标准五步拆解法（经典母题 & ★4~★5 压轴题统一引擎） ==================== */

export const FIVE_STEP_DEFS = Object.freeze([
  {
    key: 'entry',
    num: '①',
    title: '破题切入口',
    shortDesc: '题眼提取 + 命题人隐身术（隐藏物理/数学含义与命题包装）',
    kind: 'text',
    placeholder: '写出本题最关键的题眼字词、隐含条件翻译与命题人包装手法（支持 $...$ 公式）…',
  },
  {
    key: 'chain',
    num: '②',
    title: '核心推演链',
    shortDesc: '核心推演箭头链（关键物理量/数学条件严密转化）',
    kind: 'list',
    placeholder: '每行写 1 个推演环节（保存后自动渲染为箭头链，支持 $...$ 公式）：\n受力分析确立初速度方向与加速度 $a_1$\n求共速时间 $t_1$ 与相对位移 $\\Delta x$\n检验临界条件并求解目标物理量',
  },
  {
    key: 'knowledge',
    num: '③',
    title: '核心知识点',
    shortDesc: '核心知识点底座（底层定律、核心公式与适用条件）',
    kind: 'list',
    placeholder: '每行写 1 条定律/核心公式与适用条件（支持 $...$ 公式）：\n牛顿第二定律 $F_{\\text{合}}=ma$（瞬时矢量性，需明确研究对象与正方向）\n动能定理 $W_{\\text{合}}=\\Delta E_k$（适用于变力及曲线运动全过程）',
  },
  {
    key: 'template',
    num: '④',
    title: '万能解题模板',
    shortDesc: '3~4 个可迁移 SOP 标准步骤动作',
    kind: 'list',
    placeholder: '每行 1 个可迁移标准 SOP 动作（建议 3~4 步）：\n第 1 步：画初始态与转折态草图，标定已知量与隐含边界\n第 2 步：分段列核心控制方程，消去中间量\n第 3 步：代入临界边界并回检解的合理性',
  },
  {
    key: 'pitfalls',
    num: '⑤',
    title: '易错点与坑位',
    shortDesc: '高频陷阱、惯性错路与易漏临界细节',
    kind: 'list',
    placeholder: '每行 1 个高频陷阱或易漏临界细节（禁用“粗心/马虎”）：\n忽略共速后摩擦力由滑动摩擦突变为静摩擦的条件检验\n漏判物体未达到共速便滑离边界的情形',
  },
]);

const FAKE_FILLER_RES = [
  /^识别主角模型【.+】$/,
  /^触发【.+】标准模型条件$/,
  /^通法\s*[·・]\s*.+标准主线$/,
  /^巧解\s*[·・]\s*(?:图像|借「)/,
  /^写出对应守恒或临界约束方程$/,
  /^画草图、标已知量与受力\/函数性质$/,
  /^联立核心方程并代入边界条件求解$/,
  /^按阶段逐段列方程求解$/,
  /^未归类模型$/,
];

/**
 * 识别并拦截「只拿题目标签词或一句话敷衍占位」的假数据。
 */
export function isPlaceholderTagFiller(text, leadModel = '') {
  const s = String(text || '').trim();
  if (!s) return true;
  const cleanLead = String(leadModel || '').trim();
  if (cleanLead && (s === cleanLead || s === `【${cleanLead}】` || s === `「${cleanLead}」`)) {
    return true;
  }
  return FAKE_FILLER_RES.some((re) => re.test(s));
}

function normalizeStepList(val, leadModel = '') {
  const arr = Array.isArray(val)
    ? val
    : String(val || '')
        .split(/\n+|(?:\s*(?:→|=>|⟶)\s*)/)
        .map((x) => x.trim());
  return arr
    .map((x) => normalizeMasterRichText(String(x || '').replace(/^\s*(?:\d+[.、．)]|[①②③④⑤⑥⑦⑧]|[-•·])\s*/, '')))
    .filter((x) => x && !isPlaceholderTagFiller(x, leadModel));
}

function normalizeStepText(val, leadModel = '') {
  const raw = Array.isArray(val)
    ? val.map((x) => normalizeMasterRichText(x)).filter((x) => x && !isPlaceholderTagFiller(x, leadModel)).join('\n')
    : normalizeMasterRichText(val);
  if (!raw || isPlaceholderTagFiller(raw, leadModel)) return '';
  return raw;
}

/**
 * 读取当前题目的「标准五步拆解」结构（严格绑定 problemId，彻底禁止标签词自动填充假数据）。
 */
export function readFiveStepAnatomy(rec) {
  const problemId = String(rec?.id || rec?.data?.meta?.id || '').trim();
  const card = normalizeMistakeCard(rec);
  const raw = card.fiveStepAnatomy && typeof card.fiveStepAnatomy === 'object' ? card.fiveStepAnatomy : null;
  // 严格按 problemId 校验，杜绝跨题串数据
  const valid = raw && (!raw.problemId || !problemId || raw.problemId === problemId) ? raw : null;
  const srcSteps = valid?.steps && typeof valid.steps === 'object' ? valid.steps : valid || {};

  const steps = {
    entry: normalizeStepText(srcSteps.entry, card.leadModel),
    chain: normalizeStepList(srcSteps.chain, card.leadModel),
    knowledge: normalizeStepList(srcSteps.knowledge, card.leadModel),
    template: normalizeStepList(srcSteps.template, card.leadModel),
    pitfalls: normalizeStepList(srcSteps.pitfalls, card.leadModel),
  };

  const filledCount =
    (steps.entry ? 1 : 0) +
    (steps.chain.length ? 1 : 0) +
    (steps.knowledge.length ? 1 : 0) +
    (steps.template.length ? 1 : 0) +
    (steps.pitfalls.length ? 1 : 0);

  return {
    problemId,
    hasData: filledCount > 0,
    filledCount,
    steps,
    updatedAt: Number(valid?.updatedAt) || 0,
  };
}

/**
 * 构造物理版「五步深析」专属提示词（严格落地《高考物理应试工程手册》）：
 * 聚焦 25+1 主配角接口、认出模型白送条件、按事件点切分与一段一定律、P1~P4 精准卡点，严禁泛词第一刀。
 */
export function buildPhysicsFiveStepPrompt(rec, originalAnswerText = '') {
  const card = normalizeMistakeCard(rec);
  const { stem } = parseMasterStemAndSource(extractStemText(rec));
  const orig = cleanOriginalAnalysisText(originalAnswerText || extractOriginalAnswer(rec).text);
  return [
    `你是《高考物理应试工程手册》压轴题与经典母题教研导师。请严格针对下面这道物理题的原题干${orig ? '与原始解析/参考答案' : ''}，输出深度、严密的物理版「标准五步拆解法」JSON。`,
    '【物理工程铁律】',
    '1. 所有物理量、单位与方程一律使用标准 LaTeX 定界符 `$...$` 或 `$$...$$`，严禁裸露未包裹的 TeX 命令；',
    '2. 严禁写「牛顿定律 / 能量守恒 / 受力分析」等章节大词敷衍！每步必须写清可执行物理动作、作用对象与具体方程；',
    '3. 必须明确点出：① 25+1 主角模型与配角接口的衔接物理量 + 认出模型白送的默认条件；② 按事件点切分过程（事件点依据 → 所求量倒推 → 一段一定律）；③ 落到 P1(认不出模型)/P2(切不对过程)/P3(选错工具)/P4(算错) 具体卡点（严禁写“粗心/马虎”）；',
    '4. 只输出合法 JSON 对象（不要任何 Markdown 代码块围栏或额外前后说明）：',
    JSON.stringify(
      {
        entry: '① 破题切入口：标明主角模型 + 配角接口衔接传递量 + 认出模型白送的默认条件 + 题干隐含物理量翻译',
        chain: [
          '事件点 1 → 过程段 1：写出事件点依据、按所求量倒推与本段唯一主控定律（含具体 `$...$` 方程）',
          '事件点 2 → 过程段 2：写出前段输出量如何交给后段（或并行时间对齐点）及主控定律',
          '临界/边界检验：联立求解目标量并核验边界条件',
        ],
        knowledge: [
          '白送默认条件与底层定律 1（含 `$...$` 表达式）—— 适用前提与研究对象',
          '核心定律/几何约束 2（含 `$...$` 表达式）—— 适用前提与边界条件',
        ],
        template: [
          '可执行第一刀动作 1（严禁只写章节大词，写出先画什么/定什么/列什么）',
          '事件点切分与接口衔接动作 2（可迁移到同模型任意变式）',
          '所求量倒推与临界回检动作 3',
        ],
        pitfalls: [
          'P1/P2/P3/P4 卡点陷阱 1：指出具体漏切/多切/忘衔接或选错工具的惯性错路',
          'P1/P2/P3/P4 卡点陷阱 2：指出易漏的临界状态、摩擦力突变或场区边界',
        ],
      },
      null,
      2
    ),
    `\n【学科与参考模型】高中物理 · 主角：${card.leadModel || '待归类'}${card.supportModels?.length ? ` · 配角接口：${card.supportModels.join('、')}` : ''}`,
    `【原题干】\n${stem || card.title}`,
    orig ? `\n【原书完整解析 / 原始参考答案】\n${orig}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * 构造数学版「五步深析」专属提示词（严格落地《高考数学解题手册》）：
 * 聚焦数学五格归因、条件溯源（未用条件即锚点）、活工具箱（触发信号/代价/止损红线）、前向搜索换刀决策链（严禁“注意到”）、10 秒固定验算。
 */
export function buildMathFiveStepPrompt(rec, originalAnswerText = '') {
  const card = normalizeMistakeCard(rec);
  const { stem } = parseMasterStemAndSource(extractStemText(rec));
  const orig = cleanOriginalAnalysisText(originalAnswerText || extractOriginalAnswer(rec).text);
  return [
    `你是《高考数学解题手册》前向搜索教研导师。请严格针对下面这道数学题的原题干${orig ? '与原始解析/参考答案' : ''}，输出深度、严密的数学版「标准五步拆解法」JSON。`,
    '【数学前向搜索铁律】',
    '1. 所有数学公式与表达式一律使用标准 LaTeX 定界符 `$...$` 或 `$$...$$`，严禁裸露未包裹的 TeX 命令；',
    '2. 严禁出现「注意到 / 不难发现 / 易知 / 显然可得」等马后炮词汇！每一步必须写清“看到题干哪个具体结构 → 立刻落笔写什么式子 → 走不通的止损红线是什么”；',
    '3. 严禁出现「粗心 / 马虎 / 大意」及物理 P1~P4 术语；坑位必须按数学五格表定位（知识覆盖洞 / 10类运算故障 / 审题12+6最贵限定词 / 书写第二次编码扣分点 / 检索没念头或卡住未换刀），并给出一套 10 秒固定验算动作；',
    '4. 只输出合法 JSON 对象（不要任何 Markdown 代码块围栏或额外前后说明）：',
    JSON.stringify(
      {
        entry: '① 条件溯源与未用条件锚点：逐条拆解题干显性条件、12+6最贵限定词与隐含边界，标出最容易被忽略的「未用条件即锚点」',
        chain: [
          '前向第 1 步（看到题干具体式子/结构 → 立刻落笔的第一式，含 `$...$`）',
          '前向第 2 步（若首刀遇阻的换刀警报信号 → 切换后的核心转化式）',
          '前向第 3 步（收口求解 + 10 秒固定验算动作：代 $n=1$ / 查取等 / 查 $\\Delta>0$ / 法向量点乘等）',
        ],
        knowledge: [
          '活工具箱条目 1：看到【裸题结构】→ 第一笔【具体变形/公式 `$...$`】｜代价：短/中/长｜止损红线：【苗头】',
          '核心定理/边界条件 2（含 `$...$` 表达式）—— 适用条件与选填/大题区别',
        ],
        template: [
          '裸题读条件与圈最贵限定词动作（查未用条件锚点）',
          '前向试刀与止损换刀判据（可迁移到同工具任意变式）',
          '10 秒固定验算与书写防扣分收尾动作（综上 / $n=1$ / $\\Delta>0$ / 取等验证）',
        ],
        pitfalls: [
          '五格故障陷阱 1（精确到 10 类运算故障 / 审题4类 / 书写5类 / 检索2类，严禁粗心）',
          '五格故障陷阱 2（指出具体卡死点与换刀差距锚点）',
        ],
      },
      null,
      2
    ),
    `\n【学科与核心工具】高中数学 · ${card.leadModel || '综合'}`,
    `【原题干】\n${stem || card.title}`,
    orig ? `\n【原书完整解析 / 原始参考答案】\n${orig}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * 构造「标准五步拆解法」专属提示词（按学科严格分流至物理版或数学版）。
 */
export function buildFiveStepAiPrompt(rec, originalAnswerText = '') {
  const card = normalizeMistakeCard(rec);
  if (card.subject === 'math') {
    return buildMathFiveStepPrompt(rec, originalAnswerText);
  }
  return buildPhysicsFiveStepPrompt(rec, originalAnswerText);
}

/**
 * 从纯文本编号分段（①/②/③/④/⑤ 或 1./2./3./4./5.）容错解析外部 AI 非 JSON 回复。
 */
function parseFiveStepFromProseFallback(rawText, leadModel = '') {
  const txt = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!txt) return null;
  const markers = [
    { key: 'entry', re: /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*\*)?(?:①|1[.、．)])\s*破题切入口(?:\*\*)?\s*[:：]?/i },
    { key: 'chain', re: /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*\*)?(?:②|2[.、．)])\s*核心推演链(?:\*\*)?\s*[:：]?/i },
    { key: 'knowledge', re: /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*\*)?(?:③|3[.、．)])\s*核心知识点(?:\*\*)?\s*[:：]?/i },
    { key: 'template', re: /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*\*)?(?:④|4[.、．)])\s*万能解题模板(?:\*\*)?\s*[:：]?/i },
    { key: 'pitfalls', re: /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*\*)?(?:⑤|5[.、．)])\s*易错点(?:与坑位)?(?:\*\*)?\s*[:：]?/i },
  ];
  const hits = [];
  for (const m of markers) {
    const match = txt.match(m.re);
    if (match) {
      hits.push({ key: m.key, start: match.index, bodyStart: match.index + match[0].length });
    }
  }
  if (hits.length < 2) return null;
  hits.sort((a, b) => a.start - b.start);
  const out = {};
  for (let i = 0; i < hits.length; i++) {
    const cur = hits[i];
    const end = i + 1 < hits.length ? hits[i + 1].start : txt.length;
    const body = txt.slice(cur.bodyStart, end).replace(/^\s*[:：]\s*/, '').trim();
    if (cur.key === 'entry') out.entry = normalizeStepText(body, leadModel);
    else out[cur.key] = normalizeStepList(body, leadModel);
  }
  return out;
}

/**
 * 解析 AI 或外部「免 API 五步助手」输出，回填标准五步卡片并强制绑定 problemId。
 */
export function parseFiveStepAiJson(rawText, problemId = '', leadModel = '') {
  const cleaned = String(rawText || '')
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
  if (!cleaned) return { ok: false, error: '请先粘贴外部 AI 返回的五步拆解内容' };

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
        obj = null;
      }
    }
  }

  let rawSteps = null;
  if (obj && typeof obj === 'object') {
    const src = obj.steps && typeof obj.steps === 'object' ? obj.steps : obj;
    rawSteps = {
      entry: normalizeStepText(src.entry ?? src.破题切入口 ?? src.step1, leadModel),
      chain: normalizeStepList(src.chain ?? src.核心推演链 ?? src.step2, leadModel),
      knowledge: normalizeStepList(src.knowledge ?? src.核心知识点 ?? src.step3, leadModel),
      template: normalizeStepList(src.template ?? src.万能解题模板 ?? src.step4, leadModel),
      pitfalls: normalizeStepList(src.pitfalls ?? src.易错点与坑位 ?? src.step5, leadModel),
    };
  } else {
    const prose = parseFiveStepFromProseFallback(cleaned, leadModel);
    if (prose) {
      rawSteps = {
        entry: prose.entry || '',
        chain: Array.isArray(prose.chain) ? prose.chain : [],
        knowledge: Array.isArray(prose.knowledge) ? prose.knowledge : [],
        template: Array.isArray(prose.template) ? prose.template : [],
        pitfalls: Array.isArray(prose.pitfalls) ? prose.pitfalls : [],
      };
    }
  }

  if (!rawSteps) {
    return { ok: false, error: '未检测到合法的五步拆解 JSON 或 ①~⑤ 分段内容' };
  }

  const filledCount =
    (rawSteps.entry ? 1 : 0) +
    (rawSteps.chain.length ? 1 : 0) +
    (rawSteps.knowledge.length ? 1 : 0) +
    (rawSteps.template.length ? 1 : 0) +
    (rawSteps.pitfalls.length ? 1 : 0);

  if (!filledCount) {
    return { ok: false, error: '解析结果为空或仅包含无效标签占位词，请补充实质内容' };
  }

  return {
    ok: true,
    data: {
      problemId: String(problemId || '').trim(),
      steps: rawSteps,
      filledCount,
      updatedAt: Date.now(),
    },
  };
}

/** 构造「AI 拆解本题」专属提示词（仅针对本题题干，所有公式使用标准 $...$） */
export function buildMasterAnatomyAiPrompt(rec) {
  const card = normalizeMistakeCard(rec);
  const { stem } = parseMasterStemAndSource(extractStemText(rec));
  const subj = card.subject === 'math' ? '高中数学' : '高中物理';
  return [
    `你是${subj}压轴母题拆解导师。请严格只针对下面这道题的题干做「经典母题三步解剖」，所有数学/物理公式一律使用 $...$ 包裹，只输出合法 JSON（不要 Markdown 代码块围栏）：`,
    '{"translations":[{"phrase":"必须逐字出自本题题干的关键词或表达式","implicitCondition":"对应的隐含条件说明","equation":"翻译后的数学/物理方程（用 $...$ 包裹公式）"}],"slices":[{"stageTitle":"阶段名称","condition":"触发前提","lawOrMethod":"核心规律与方程（用 $...$）","turningPoint":"临界转折点"}],"solutions":[{"methodName":"解法名称","keyIdea":"核心切入思路（用 $...$）","pros":"适用场景与优势"}]}',
    `\n主角模型：${card.leadModel}`,
    `本题题干：\n${stem}`,
  ].join('\n');
}

/** 解析 AI 返回的母题三步解剖 JSON，并强制盖章绑定当前 problemId */
export function parseMasterAnatomyAiJson(rawText, problemId = '') {
  const cleaned = String(rawText || '')
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
  if (!cleaned) return { ok: false, error: '请粘贴 AI 返回的 JSON 结果' };
  let obj = null;
  try {
    obj = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try { obj = JSON.parse(cleaned.slice(start, end + 1)); } catch { return { ok: false, error: 'JSON 解析失败' }; }
    } else {
      return { ok: false, error: '未检测到合法 JSON 对象' };
    }
  }
  if (!obj || typeof obj !== 'object') return { ok: false, error: '无效的 JSON 对象' };

  const pid = String(problemId || '').trim();
  const now = Date.now().toString(36);
  const translations = (Array.isArray(obj.translations) ? obj.translations : [])
    .filter((t) => t && String(t.phrase || '').trim())
    .map((t, i) => ({
      id: `tr-${now}-${i + 1}`,
      problemId: pid,
      phrase: normalizeMasterRichText(t.phrase),
      implicitCondition: normalizeMasterRichText(t.implicitCondition || ''),
      equation: normalizeMasterRichText(t.equation || ''),
    }));
  const slices = (Array.isArray(obj.slices) ? obj.slices : [])
    .filter((s) => s && String(s.lawOrMethod || s.stageTitle || '').trim())
    .map((s, i) => ({
      id: `sl-${now}-${i + 1}`,
      stageTitle: normalizeMasterRichText(s.stageTitle || `阶段 ${i + 1}`),
      condition: normalizeMasterRichText(s.condition || ''),
      lawOrMethod: normalizeMasterRichText(s.lawOrMethod || ''),
      turningPoint: normalizeMasterRichText(s.turningPoint || ''),
    }));
  const solutions = (Array.isArray(obj.solutions) ? obj.solutions : [])
    .filter((s) => s && String(s.methodName || s.keyIdea || '').trim())
    .map((s, i) => ({
      id: `sol-${now}-${i + 1}`,
      methodName: normalizeMasterRichText(s.methodName || `解法 ${i + 1}`),
      keyIdea: normalizeMasterRichText(s.keyIdea || ''),
      pros: normalizeMasterRichText(s.pros || ''),
    }));

  if (!translations.length && !slices.length && !solutions.length) {
    return { ok: false, error: '未解析到有效的拆解字段' };
  }
  return { ok: true, data: { problemId: pid, translations, slices, solutions } };
}

/** 扫描题干中的 $...$ / $$...$$ 数学定界符区间，防止高亮切词截断公式导致源码裸露 */
function findMathSpans(text) {
  const spans = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    if (text[i] === '\\' && text[i + 1] === '$') {
      i += 2;
      continue;
    }
    if (text[i] === '$') {
      const isDisplay = text[i + 1] === '$';
      const delimLen = isDisplay ? 2 : 1;
      let j = i + delimLen;
      let end = -1;
      while (j < n) {
        if (text[j] === '\\') { j += 2; continue; }
        if (isDisplay) {
          if (text[j] === '$' && text[j + 1] === '$') { end = j + 2; break; }
        } else if (text[j] === '$') {
          end = j + 1;
          break;
        }
        j += 1;
      }
      if (end > i) {
        spans.push([i, end]);
        i = end;
        continue;
      }
    }
    i += 1;
  }
  return spans;
}

/**
 * 将题干文本按条件翻译关键词切分为普通片段与高亮可点击片段（严格保护 $...$ / $$...$$ 公式完整性）。
 */
export function tokenizeStemWithTranslations(stem, translations = []) {
  const text = String(stem || '');
  if (!text) return [];
  const mathSpans = findMathSpans(text);
  const slicesThroughMath = (start, end) =>
    mathSpans.some(([ms, me]) => (start > ms && start < me) || (end > ms && end < me));

  const hits = [];
  for (const tr of Array.isArray(translations) ? translations : []) {
    const phrase = String(tr?.phrase || '').trim();
    if (!phrase) continue;
    const idx = text.indexOf(phrase);
    if (idx >= 0 && !slicesThroughMath(idx, idx + phrase.length)) {
      hits.push({ start: idx, end: idx + phrase.length, tr });
    }
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);

  const clean = [];
  for (const h of hits) {
    const prev = clean[clean.length - 1];
    if (prev && h.start < prev.end) continue;
    clean.push(h);
  }

  const out = [];
  let cursor = 0;
  for (const h of clean) {
    if (h.start > cursor) out.push({ kind: 'text', text: text.slice(cursor, h.start) });
    out.push({ kind: 'highlight', text: text.slice(h.start, h.end), translation: h.tr });
    cursor = h.end;
  }
  if (cursor < text.length) out.push({ kind: 'text', text: text.slice(cursor) });
  return out.length ? out : [{ kind: 'text', text }];
}
