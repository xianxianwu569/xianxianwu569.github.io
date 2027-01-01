/**
 * 文言精读台 V3 核心模块：
 * 1. 封闭词表校验与旧版 5 类议论文向下兼容
 * 2. 化繁就简引擎：graph 若无真实分叉/并列/对立，自动降级为 chain
 * 3. 标志词与 △ 隐性断点的句内精确锚点切分（禁用全局正则）
 * 4. 3 类细粒度不熟标记（无整篇标签）的高频聚合、本地持久化与 Markdown 导出
 */
import { bus } from './bus.js';

export const GENRE_ENUM = new Set([
  'narrative',          // 史传
  'history_argument',   // 史论
  'political_argument', // 政论
  'memorial',           // 奏疏
  'essay',              // 杂记
  'multi',              // 多材料（2~3则）
]);

export const GENRE_LABELS = Object.freeze({
  narrative: '史传',
  history_argument: '史论',
  political_argument: '政论',
  memorial: '奏疏',
  essay: '杂记',
  multi: '多材料',
});

export const LEGACY_ARG_TYPES = new Set([
  'total_parallel',
  'refute_establish',
  'contrast',
  'story_to_reason',
  'progressive',
]);

export const ARG_TYPE_LABELS = Object.freeze({
  total_parallel: '总分并列',
  refute_establish: '破立结合',
  contrast: '正反对比',
  story_to_reason: '借事寓理',
  progressive: '层进推因',
});

export const GRAPH_PREFERRED_ARG_TYPES = new Set([
  'total_parallel',
  'refute_establish',
  'contrast',
]);

export const MARKER_CATEGORIES = {
  time_office: { key: 'time_office', label: '时间/官职', tone: 'teal' },
  thesis_tone: { key: 'thesis_tone', label: '论点/语气', tone: 'blue' },
  transition: { key: 'transition', label: '转换/连词', tone: 'green' },
  scene_to_arg: { key: 'scene_to_arg', label: '由景入议', tone: 'purple' },
  implicit_break: { key: 'implicit_break', label: '△ 隐性断点', tone: 'amber' },
};

export const MARKER_CATEGORY_LIST = Object.freeze(Object.values(MARKER_CATEGORIES));

export const KEY_SENTENCE_ROLES = Object.freeze({
  main_thesis: { key: 'main_thesis', label: '中心论点', badge: '主论' },
  sub_thesis: { key: 'sub_thesis', label: '分论点', badge: '分论' },
});

export const KEY_SENTENCE_ROLE_ENUM = new Set(['main_thesis', 'sub_thesis']);

export const SHORT_THESIS_FALLBACK_MAX_LEN = 70;

const MAIN_THESIS_FALLBACK_STAGES = new Set(['立论', '归结', '总论点', '归结主旨']);
const SUB_THESIS_FALLBACK_STAGES = new Set(['分论', '分论点', '立论阐发']);

/** 卡片节点角色封闭白名单（10 项，彻底与边关系解耦，管“这一块自身干什么”） */
export const STAGE_WHITELIST = new Set([
  // 叙事类（5）
  '起因', '经过', '转折点', '结局', '评点',
  // 说理类（5）
  '立论', '分论', '论据', '反驳', '归结',
]);

/** 箭头边关系封闭白名单（14 项，按 4 大类正交组织，管“两块之间的逻辑”） */
export const EDGE_RELATION_WHITELIST = new Set([
  // 推进与并列（3）
  '顺承', '并列', '递进',
  // 展开与支撑（3）
  '解说', '例证', '设喻',
  // 转折与对照（4）
  '转折', '让步', '对比', '破立',
  // 因果与收束（4）
  '因果', '假设', '转入议论', '总结',
]);

/** 暖琥珀淡底胶囊边关系（转折/对照类）；其余非「顺承」边统一用薄荷森绿淡底胶囊 */
export const AMBER_EDGE_RELATIONS = new Set(['转折', '让步', '对比', '破立']);

/** 暖琥珀淡底卡片角色微标；其余 8 项卡片角色统一用薄荷森绿淡底 */
export const AMBER_STAGE_ROLES = new Set(['转折点', '反驳']);

/** chain / graph 视图中会显示文字胶囊的边关系（除「顺承」外全部 13 项；「顺承」仅画细竖线与小箭头 ↓） */
export const CHAIN_PIVOT_EDGE_RELATIONS = new Set(
  [...EDGE_RELATION_WHITELIST].filter((rel) => rel !== '顺承')
);

/** 旧版边关系词自动归一化映射（兼容已入库旧篇目，无需重解析） */
export const LEGACY_EDGE_MAP = Object.freeze({
  顺承推进: '顺承',
  应问: '顺承',
  答问: '顺承',
  移步观景: '顺承',
  并列支撑: '并列',
  层层递进: '递进',
  细节补充: '解说',
  设喻推进: '设喻',
  由理入喻: '设喻',
  转折应对: '转折',
  矛盾激化: '转折',
  正反对照: '对比',
  衬托对比: '对比',
  先破后立: '破立',
  因果达成: '因果',
  依策而行: '因果',
  由景入议: '转入议论',
  总结收束: '总结',
});

/** 旧版卡片角色词自动归一化映射（兼容已入库旧篇目，无需重解析） */
export const LEGACY_STAGE_MAP = Object.freeze({
  背景: '起因',
  背景起因: '起因',
  问计: '起因',
  缘起: '起因',
  破题陈情: '起因',
  任务困境: '经过',
  摹景: '经过',
  依策践行: '经过',
  由言到行: '经过',
  核心冲突: '转折点',
  转折应对: '转折点',
  结果影响: '结局',
  结局评价: '结局',
  见效归附: '结局',
  总论点: '立论',
  立论阐发: '立论',
  分论点: '分论',
  '献策·明理': '分论',
  陈说利害: '分论',
  摆弊献策: '分论',
  '献策·落点': '论据',
  设喻劝说: '论据',
  正反对比: '论据',
  驳斥俗见: '反驳',
  归结主旨: '归结',
  恳切收束: '归结',
  生议: '评点',
});

/** 归一化边关系：命中 14 项白名单直接保留，命中旧词表自动映射，其余异常值兜底为「顺承」 */
export function normalizeEdgeRelation(val = '') {
  const s = String(val || '').trim();
  if (!s) return '顺承';
  if (EDGE_RELATION_WHITELIST.has(s)) return s;
  if (Object.prototype.hasOwnProperty.call(LEGACY_EDGE_MAP, s)) return LEGACY_EDGE_MAP[s];
  return '顺承';
}

/** 归一化卡片节点角色：剥离「第X段 · 」前缀，命中 10 项白名单保留，命中旧词表自动映射，其余安全置空 */
export function normalizeStageRole(val = '') {
  const s = stripParagraphPrefix(String(val || '').trim());
  if (!s) return '';
  if (STAGE_WHITELIST.has(s)) return s;
  if (Object.prototype.hasOwnProperty.call(LEGACY_STAGE_MAP, s)) return LEGACY_STAGE_MAP[s];
  return '';
}

export const MULTI_COMBO_WHITELIST = new Set([
  '纪传+史论', '同人双评', '跨代并置', '其他多材',
]);

export const MULTI_RELEVANCE_WHITELIST = new Set([
  '强挂钩', '局部呼应', '平行并置',
]);

export const BOOKMARK_CATEGORIES = {
  marker: '标志词与 △ 断点',
  slice: '切分与逻辑弱点',
  multi: '多材关系弱点',
};

export const BOOKMARK_REASONS = new Set([
  '漏切边界', '漏看 △ 隐转', '误判标志词', '多材关系看偏',
]);

export const CLASSICAL_BOOKMARKS_KEY = 'bojian_classical_bookmarks_v3';

const sanitizeEnum = (val, whitelist, fallback) =>
  whitelist.has(val) ? val : fallback;

const MATERIAL_PREFIX_CAPTURE_RE = /^\s*(材料\s*[一二三四1-4])\s*[·・:：、\-—–\s]*(.*)$/;
const MATERIAL_PREFIX_RE = /^\s*材料\s*[一二三四1-4]\s*[·・:：、\-—–\s]*/;

const DYNASTY_TOKEN_SRC = '(?:先秦|春秋战国|春秋|战国|秦|西汉|东汉|两汉|汉|三国|曹魏|蜀汉|东吴|魏|蜀|吴|西晋|东晋|两晋|晋|南北朝|南朝|北朝|隋|唐|五代十国|五代|北宋|南宋|两宋|宋|辽|金|元|明|清|近代|现代|当代)';
const ERA_TOKEN_SRC = `(?:${DYNASTY_TOKEN_SRC}|(?:19|20)\\d{2}年?)`;
const LEAD_BRACKET_DYNASTY_RE = new RegExp(`^[（(\\[【]\\s*${DYNASTY_TOKEN_SRC}\\s*[）)\\]】]\\s*`);
const LEAD_PLAIN_DYNASTY_RE = new RegExp(`^${DYNASTY_TOKEN_SRC}\\s*[·・:：/\\-—–\\s]+`);
const LEAD_BRACKET_YEAR_RE = /^[（(\[【]\s*(?:19|20)\d{2}年?\s*[）)\]】]\s*/;
const LEAD_YEAR_ONLY_RE = /^(?:19|20)\d{2}年?\s*[·・:：/\-—–\s]*/;
const LEAD_AUTHOR_SEP_RE = /^[\u4e00-\u9fa5]{2,4}\s*[·・:：/\s]+(.+)$/;
const KEEP_DISTINCTION_TAIL_RE = /(?:双选|合评)/;

function cleanSingleTitleSegment(raw = '') {
  let s = String(raw || '').trim();
  if (!s) return '';
  s = s.replace(MATERIAL_PREFIX_RE, '').trim();
  if (!s || /^[·・:：、\-—–\s]*$/.test(s)) return '';

  // 情况 1：含书名号《...》
  const firstOpen = s.indexOf('《');
  const lastClose = s.lastIndexOf('》');
  if (firstOpen !== -1 && lastClose > firstOpen) {
    const bookCore = s.slice(firstOpen, lastClose + 1).trim();
    const tail = s.slice(lastClose + 1).trim();
    if (!tail) return bookCore;

    // 保留紧跟的「节选」或「（节选）」，同时剥离其后的作者/朝代/年份标注
    if (/^节选/.test(tail)) return `${bookCore}节选`;
    if (/^[（(]\s*节选\s*[）)]/.test(tail)) return `${bookCore}（节选）`;

    // 保留非作者/非年代的多材区分副标题（如「（双材料）」「（赤壁前后双选）」「合评」）
    if (KEEP_DISTINCTION_TAIL_RE.test(tail)) {
      return `${bookCore}${tail}`;
    }
    return bookCore;
  }

  // 情况 2：不含书名号
  let hadDynastyPrefix = false;
  while (true) {
    if (LEAD_BRACKET_DYNASTY_RE.test(s)) {
      s = s.replace(LEAD_BRACKET_DYNASTY_RE, '').trim();
      hadDynastyPrefix = true;
      continue;
    }
    if (LEAD_PLAIN_DYNASTY_RE.test(s)) {
      s = s.replace(LEAD_PLAIN_DYNASTY_RE, '').trim();
      hadDynastyPrefix = true;
      continue;
    }
    if (LEAD_BRACKET_YEAR_RE.test(s)) {
      s = s.replace(LEAD_BRACKET_YEAR_RE, '').trim();
      continue;
    }
    if (LEAD_YEAR_ONLY_RE.test(s)) {
      s = s.replace(LEAD_YEAR_ONLY_RE, '').trim();
      continue;
    }
    break;
  }

  // 先剥离末尾「——作者」/「—作者」后缀及末尾括号内的作者/朝代/年份标注
  s = s.replace(/\s*[—–-]{1,2}\s*[\u4e00-\u9fa5A-Za-z0-9·・\s]{1,12}$/, '').trim();
  while (true) {
    const m = s.match(/^(.*?)\s*[（(]([^（）()]+)[）)]\s*$/);
    if (!m || !m[1].trim()) break;
    const inner = m[2].trim();
    if (inner === '节选' || KEEP_DISTINCTION_TAIL_RE.test(inner)) break;
    s = m[1].trim();
  }

  // 若已剥离朝代前缀，且紧跟「2~4字作者名 + ·/：/空格 + 篇名」，继续剥离作者名
  if (hadDynastyPrefix) {
    const m = s.match(LEAD_AUTHOR_SEP_RE);
    if (m && m[1] && m[1].trim()) {
      s = m[1].trim();
    }
  }

  return s;
}

/**
 * 统一标题清洗：去除作者姓名、朝代、年份与「材料一/二」前缀；
 * - 含书名号时剥离首个《之前前缀与末个》之后作者/年代标注（保留「节选」/「（节选）」）；
 * - 已用「 ＋ 」拼接的多材料标题按段逐一清洗并去重重拼。
 */
export function stripAuthorAndEra(rawTitle = '') {
  const s = String(rawTitle || '').trim();
  if (!s) return '';
  if (s.includes('＋')) {
    const parts = s
      .split(/\s*＋\s*/)
      .map(cleanSingleTitleSegment)
      .filter(Boolean);
    const unique = [];
    for (const p of parts) {
      if (!unique.includes(p)) unique.push(p);
    }
    return unique.join(' ＋ ');
  }
  return cleanSingleTitleSegment(s);
}

/**
 * 清洗子材料卡片标签：保留「材料一 · 」/「材料二 · 」前缀，仅对后面的篇名执行去作者/年代清洗
 */
export function formatMaterialLabel(rawLabel = '', fallbackPrefix = '') {
  const s = String(rawLabel || '').trim();
  if (!s) return String(fallbackPrefix || '').trim();
  const m = s.match(MATERIAL_PREFIX_CAPTURE_RE);
  if (m) {
    const prefix = m[1].replace(/\s+/g, '');
    const restClean = stripAuthorAndEra(m[2] || '');
    return restClean ? `${prefix} · ${restClean}` : prefix;
  }
  const cleaned = stripAuthorAndEra(s);
  if (fallbackPrefix && cleaned) return `${fallbackPrefix} · ${cleaned}`;
  return cleaned || String(fallbackPrefix || '').trim();
}

function cleanMaterialNameCandidate(raw) {
  return stripAuthorAndEra(raw);
}

function extractCleanMaterialName(mat = {}) {
  if (!mat || typeof mat !== 'object') return '';
  const cSource = cleanMaterialNameCandidate(mat.source);
  const cTitle = cleanMaterialNameCandidate(mat.title);
  const cLabel = cleanMaterialNameCandidate(mat.label);
  const candidates = [cSource, cTitle, cLabel].filter(Boolean);
  if (!candidates.length) return '';
  // 优先保留含书名号的规范篇名/出处，其次按 source > title > label 顺序
  const withBook = candidates.find((c) => c.includes('《') && c.includes('》'));
  return withBook || candidates[0];
}

function stripOuterBookMarks(name = '') {
  const s = String(name || '').trim();
  if (s.startsWith('《') && s.endsWith('》') && s.indexOf('》') === s.length - 1) {
    return s.slice(1, -1).trim();
  }
  return s;
}

/**
 * 统一文言文展示标题（兼容已入库旧记录与 V3 解析结构）：
 * - 单篇材料：保持原标题逻辑不变；
 * - 多材料（genre === 'multi' 或 materials.length >= 2）：同时显示全部材料名，用 ` ＋ ` 拼接；
 *   若原标题已包含全部有效材料名则直接保留，不重复拼接；若全部材料清洗后同名则返回 `${name}（双材料）` 或保留原区分标题。
 */
export function formatClassicalDisplayTitle(recordOrAnalysis, fallbackTitle = '') {
  const fb = String(fallbackTitle || '').trim();
  if (!recordOrAnalysis || typeof recordOrAnalysis !== 'object') {
    return fb;
  }

  const analysis = recordOrAnalysis.analysisV3 && typeof recordOrAnalysis.analysisV3 === 'object'
    ? recordOrAnalysis.analysisV3
    : recordOrAnalysis;
  const existingTitle = stripAuthorAndEra(recordOrAnalysis.title || analysis.title || '');
  const mats = Array.isArray(analysis.materials)
    ? analysis.materials
    : (Array.isArray(recordOrAnalysis.materials) ? recordOrAnalysis.materials : []);
  const isMulti = analysis.genre === 'multi' || recordOrAnalysis.genre === 'multi' || mats.length >= 2;

  if (!isMulti || mats.length < 2) {
    return existingTitle || stripAuthorAndEra(fb) || fb;
  }

  const extracted = mats.map(extractCleanMaterialName).filter(Boolean);
  const uniqueNames = [];
  for (const name of extracted) {
    if (!uniqueNames.includes(name)) uniqueNames.push(name);
  }

  if (uniqueNames.length >= 2) {
    // 若已有标题已经同时包含全部去重后的有效材料名，直接返回原标题避免重复拼接
    if (existingTitle) {
      const allIncluded = uniqueNames.every((name) => {
        const bare = stripOuterBookMarks(name);
        return existingTitle.includes(name) || (bare.length >= 2 && existingTitle.includes(bare));
      });
      if (allIncluded) return existingTitle;
    }
    return uniqueNames.join(' ＋ ');
  }

  if (uniqueNames.length === 1) {
    const onlyName = uniqueNames[0];
    const bare = stripOuterBookMarks(onlyName);
    // 若原标题已含该名且带有额外区分副标题（如「（赤壁前后双选）」），则保留原标题；否则直接返回纯净篇名，不追加「（双材料）/（多材料）」
    if (
      existingTitle &&
      (existingTitle.includes(onlyName) || (bare.length >= 2 && existingTitle.includes(bare))) &&
      existingTitle.length > onlyName.length &&
      !existingTitle.includes(`${onlyName} ＋ ${onlyName}`)
    ) {
      return existingTitle;
    }
    return onlyName;
  }

  return existingTitle || fb;
}

/**
 * 过滤掉指向不存在节点的断链边，确保图与链拓扑合法
 */
export function sanitizeEdges(nodes = [], edges = []) {
  const validIds = new Set(nodes.map((n) => n.id).filter(Boolean));
  const seen = new Set();
  const clean = [];

  for (const e of Array.isArray(edges) ? edges : []) {
    if (!e || !validIds.has(e.from) || !validIds.has(e.to) || e.from === e.to) {
      continue;
    }
    const key = `${e.from}->${e.to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({
      from: e.from,
      to: e.to,
      relation: normalizeEdgeRelation(e.relation),
    });
  }
  return clean;
}

/**
 * 化繁就简判定：
 * 只有存在真实 1->N 分叉、N->1 汇聚，或明确并列/对立分组时才用 graph；
 * 否则一律自动降级为 chain，避免空轨道与强行画网图。
 */
export function resolveLayout(requestedLayout, nodes = [], edges = [], argType = '') {
  if (!Array.isArray(nodes) || nodes.length <= 2) return 'chain';

  const cleanEdges = sanitizeEdges(nodes, edges);
  const outDeg = new Map();
  const inDeg = new Map();
  for (const e of cleanEdges) {
    outDeg.set(e.from, (outDeg.get(e.from) || 0) + 1);
    inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
  }

  const maxOut = Math.max(0, ...outDeg.values());
  const maxIn = Math.max(0, ...inDeg.values());
  const hasRealBranch = maxOut > 1 || maxIn > 1;

  const branchGroups = new Set(
    nodes.map((n) => n.branchGroup || n.side).filter(Boolean)
  );
  const hasExplicitParallelGroup = branchGroups.size >= 2;

  if (requestedLayout === 'graph') {
    return hasRealBranch || hasExplicitParallelGroup ? 'graph' : 'chain';
  }
  if (!requestedLayout && GRAPH_PREFERRED_ARG_TYPES.has(argType)) {
    return hasRealBranch || hasExplicitParallelGroup ? 'graph' : 'chain';
  }
  return 'chain';
}

function normalizeMarkers(markers) {
  const clean = [];
  for (const m of markers) {
    if (!m || !MARKER_CATEGORIES[m.category]) continue;
    if (m.category === 'implicit_break') {
      if (!m.afterText && !m.beforeText) continue;
      clean.push({
        id: m.id || `mk_${clean.length + 1}`,
        category: 'implicit_break',
        afterText: String(m.afterText || ''),
        beforeText: String(m.beforeText || ''),
        impliedWord: String(m.impliedWord || '于是/然而').trim(),
        logicType: String(m.logicType || '隐含转折').trim(),
        reason: String(m.reason || '').trim(),
      });
    } else {
      if (!m.term) continue;
      clean.push({
        id: m.id || `mk_${clean.length + 1}`,
        category: m.category,
        term: String(m.term).trim(),
        context: String(m.context || '').trim(),
        note: String(m.note || '').trim(),
      });
    }
  }
  return clean;
}

function normalizeKeySentences(rawList) {
  const clean = [];
  for (const ks of Array.isArray(rawList) ? rawList : []) {
    if (!ks || typeof ks !== 'object') continue;
    if (!KEY_SENTENCE_ROLE_ENUM.has(ks.role)) continue;
    const quote = String(ks.quote || '').trim();
    if (!quote) continue;
    clean.push({
      id: String(ks.id || `ks_${clean.length + 1}`).trim(),
      role: ks.role,
      quote,
      note: String(ks.note || '').trim(),
    });
  }
  return clean;
}

const CLOSING_TO_OPENING_PUNCT = Object.freeze({
  '”': '“',
  '’': '‘',
  '』': '『',
  '」': '「',
  '）': '（',
  ')': '(',
  '》': '《',
});

const LEADING_CLOSING_PUNCT_RE = /^(\s*)([”’』」）)》])/;

function countChar(str, ch) {
  let n = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === ch) n += 1;
  }
  return n;
}

/**
 * 修复相邻切片边界的孤立闭合标点（如后一块 text 开头残留右引号 `”`、`’`、`』`、`」`、`）`、`》`）：
 * 当且仅当前一块存在未闭合的对应开标点时，将该闭合标点移回前一块 text 末尾，并清理后一块首位空白。
 */
export function repairBlockBoundaryPunctuation(blocks = []) {
  if (!Array.isArray(blocks) || blocks.length < 2) {
    return Array.isArray(blocks) ? blocks : [];
  }
  const list = blocks.map((b) => (b && typeof b === 'object' ? { ...b } : b));
  for (let i = 0; i < list.length - 1; i++) {
    const prev = list[i];
    const next = list[i + 1];
    if (!prev || !next || typeof prev.text !== 'string' || typeof next.text !== 'string') continue;

    while (true) {
      const m = next.text.match(LEADING_CLOSING_PUNCT_RE);
      if (!m) break;
      const closeChar = m[2];
      const openChar = CLOSING_TO_OPENING_PUNCT[closeChar];
      if (!openChar) break;
      if (countChar(prev.text, openChar) <= countChar(prev.text, closeChar)) break;

      prev.text = `${prev.text}${closeChar}`;
      next.text = next.text.slice(m[0].length).replace(/^\s+/, '');
    }
  }
  return list;
}

/**
 * 标准化单个文本块的结构（同时兼容旧版议论文与新版传记/杂记/奏疏）
 */
function normalizeSingleUnit(raw = {}) {
  const isLegacyArg = !raw.genre && LEGACY_ARG_TYPES.has(raw.argType || raw.structureType);
  const argType = raw.argType || raw.structureType || '';
  const genre = isLegacyArg
    ? 'history_argument'
    : sanitizeEnum(raw.genre, GENRE_ENUM, 'narrative');

  const physParas = Array.isArray(raw.physicalParagraphs)
    ? raw.physicalParagraphs.map((s) => String(s || '').trim())
    : Array.isArray(raw.paragraphs)
      ? raw.paragraphs.map((p) => String(p?.text || '').trim())
      : [];

  let rawBlocks = Array.isArray(raw.blocks)
    ? raw.blocks
    : Array.isArray(raw.events)
      ? raw.events
      : Array.isArray(raw.nodes)
        ? raw.nodes
        : [];

  let rawEdges = Array.isArray(raw.edges) ? raw.edges : [];
  if (!rawBlocks.length && Array.isArray(raw.graph?.nodes) && raw.graph.nodes.length) {
    rawBlocks = raw.graph.nodes.map((n, idx) => {
      const pIdx = Number.isFinite(Number(n.paraIndex)) && Number(n.paraIndex) >= 1
        ? Number(n.paraIndex) - 1
        : idx;
      return {
        id: n.id || `b${idx + 1}`,
        paraIdx: pIdx,
        title: n.title || n.role || `块${idx + 1}`,
        stage: n.stage || n.role || '',
        summary: n.summary || n.title || '',
        text: physParas[pIdx] || '',
        branchGroup: n.branchGroup || (Number.isFinite(Number(n.col)) && Number(n.col) > 0 ? `col_${n.col}` : ''),
      };
    });
    if (!rawEdges.length && Array.isArray(raw.graph?.edges)) {
      rawEdges = raw.graph.edges;
    }
  }

  const rawNormalizedBlocks = rawBlocks.map((b, idx) => {
    const rawStage = stripParagraphPrefix(String(b.stage || b.role || '').trim());
    const normalizedStage = normalizeStageRole(rawStage);
    const baseBlock = {
      id: b.id || `b${idx + 1}`,
      paraIdx: Number.isInteger(b.paraIdx) ? b.paraIdx : idx,
      title: String(b.title || `块${idx + 1}`).trim(),
      stage: normalizedStage,
      summary: String(b.summary || b.label || '').trim(),
      text: String(b.text || b.quote || '').trim(),
      translation: String(b.translation || '').trim(),
      traits: Array.isArray(b.traits) ? b.traits.map(String).filter(Boolean).slice(0, 4) : [],
      branchGroup: b.branchGroup || b.side || '',
      crossRef: b.crossRef && b.crossRef.targetMaterialId && b.crossRef.targetBlockId
        ? {
            targetMaterialId: String(b.crossRef.targetMaterialId),
            targetBlockId: String(b.crossRef.targetBlockId),
            label: String(b.crossRef.label || '呼应').slice(0, 16),
          }
        : null,
      keySentences: Array.isArray(b.keySentences) ? normalizeKeySentences(b.keySentences) : [],
      markers: Array.isArray(b.markers) ? normalizeMarkers(b.markers) : [],
    };
    // 保留旧值「立论阐发 → sub_thesis」的短块兜底判断，再统一落为新 10 项 stage
    if (!baseBlock.keySentences.length && rawStage && rawStage !== normalizedStage && SUB_THESIS_FALLBACK_STAGES.has(rawStage)) {
      const fb = resolveEffectiveKeySentences({ ...baseBlock, stage: rawStage });
      if (fb.length) baseBlock.keySentences = fb;
    }
    return baseBlock;
  });

  const blocks = repairBlockBoundaryPunctuation(rawNormalizedBlocks).map((b) => {
    const effectiveKs = resolveEffectiveKeySentences(b);
    return effectiveKs.length !== b.keySentences.length ? { ...b, keySentences: effectiveKs } : b;
  });

  const edges = sanitizeEdges(blocks, rawEdges);
  const layout = resolveLayout(raw.layout, blocks, edges, argType);

  return {
    id: String(raw.id || 'm1'),
    label: formatMaterialLabel(raw.label || ''),
    title: stripAuthorAndEra(raw.title || ''),
    source: String(raw.source || '').trim(),
    genre,
    argType: LEGACY_ARG_TYPES.has(argType) ? argType : '',
    layout,
    // 奏疏专属轻量语境条（其他体裁为空）
    memorialContext: genre === 'memorial' && raw.memorialContext
      ? {
          target: String(raw.memorialContext.target || '').trim(),
          strategy: String(raw.memorialContext.strategy || '').trim(),
        }
      : null,
    blocks,
    edges,
    examTip: String(raw.examTip || '').trim(),
    // 保留旧版节点网图原始字段，确保现有 GraphView 零破坏回退
    legacyGraph: isLegacyArg && raw.graph ? raw.graph : null,
  };
}

/**
 * 判断原始 JSON 是否为 V3 协议载荷（区别于旧版 V2.2 paragraphs/graph 格式）
 */
export function isV3ClassicalPayload(rawInput) {
  if (!rawInput || typeof rawInput !== 'object') return false;
  const data = rawInput.structure && typeof rawInput.structure === 'object'
    ? rawInput.structure
    : rawInput;
  if (data.schemaVersion === 3) return true;
  if (GENRE_ENUM.has(data.genre)) return true;
  if (Array.isArray(data.blocks) && data.blocks.length > 0) return true;
  if (data.multiOverview && typeof data.multiOverview === 'object') return true;
  if (Array.isArray(data.materials) && data.materials.some((m) =>
    m && typeof m === 'object' && (GENRE_ENUM.has(m.genre) || (Array.isArray(m.blocks) && m.blocks.length > 0))
  )) {
    return true;
  }
  return false;
}

/**
 * 顶层标准化入口：自动识别单篇 / 多材料 / 旧版议论文，兼容免 API 助手的 structure 载荷
 */
export function normalizeClassicalAnalysis(rawInput) {
  if (!rawInput || typeof rawInput !== 'object') {
    throw new Error('无效的文言结构解析数据');
  }
  const data = rawInput.structure && typeof rawInput.structure === 'object'
    ? rawInput.structure
    : rawInput;

  const isMulti =
    data.genre === 'multi' ||
    (Array.isArray(data.materials) && data.materials.length >= 2);

  if (isMulti) {
    const materials = (data.materials || []).slice(0, 3).map((m, idx) =>
      normalizeSingleUnit({
        ...m,
        id: m.id || `m${idx + 1}`,
        label: m.label || `材料${['一', '二', '三'][idx]}`,
      })
    );
    const multiResult = {
      schemaVersion: 3,
      genre: 'multi',
      title: String(data.title || '').trim(),
      source: String(data.source || '').trim(),
      multiOverview: {
        comboType: sanitizeEnum(data.multiOverview?.comboType, MULTI_COMBO_WHITELIST, '其他多材'),
        relevance: sanitizeEnum(data.multiOverview?.relevance, MULTI_RELEVANCE_WHITELIST, '局部呼应'),
        summary: String(data.multiOverview?.summary || '').trim(),
        comparisons: Array.isArray(data.multiOverview?.comparisons)
          ? data.multiOverview.comparisons.slice(0, 3).map((row) => ({
              dimension: String(row.dimension || '').trim(),
              detail: String(row.detail || '').trim(),
            })).filter((r) => r.dimension && r.detail)
          : [],
        examTip: String(data.multiOverview?.examTip || data.examTip || '').trim(),
      },
      materials,
    };
    multiResult.title = formatClassicalDisplayTitle(multiResult, multiResult.title);
    return multiResult;
  }

  // 兼容单元素 materials: [unit] 包装
  const unitSource = Array.isArray(data.materials) && data.materials.length === 1
    ? { title: data.title, source: data.source, ...data.materials[0] }
    : data;

  return {
    schemaVersion: 3,
    ...normalizeSingleUnit(unitSource),
  };
}

/**
 * 句内精确锚点切分：把一段原文切成「普通文本 / 标志词高亮 / △ 隐性断点」顺序数组
 * 严格依赖 context / afterText 定位，绝不全局正则替换
 */
export function buildAnnotatedSegments(text = '', markers = [], activeCategories = new Set()) {
  if (!text) return [];
  const activeSet = activeCategories instanceof Set
    ? activeCategories
    : new Set(Array.isArray(activeCategories) ? activeCategories : []);
  const enabled = (Array.isArray(markers) ? markers : []).filter((m) =>
    m && activeSet.has(m.category)
  );
  if (enabled.length === 0) return [{ type: 'text', text }];

  const spans = [];      // { start, end, marker }
  const insertions = []; // { pos, marker }

  for (const m of enabled) {
    if (m.category === 'implicit_break') {
      let pos = -1;
      if (m.afterText) {
        const idx = text.indexOf(m.afterText);
        if (idx !== -1) pos = idx + m.afterText.length;
      }
      if (pos === -1 && m.beforeText) {
        const idx = text.indexOf(m.beforeText);
        if (idx !== -1) pos = idx;
      }
      if (pos >= 0 && pos <= text.length) {
        insertions.push({ pos, marker: m });
      }
    } else {
      let start = -1;
      if (m.context) {
        const ctxIdx = text.indexOf(m.context);
        if (ctxIdx !== -1) {
          const innerIdx = m.context.indexOf(m.term);
          if (innerIdx !== -1) start = ctxIdx + innerIdx;
        }
      }
      if (start === -1) {
        start = text.indexOf(m.term);
      }
      if (start !== -1) {
        spans.push({ start, end: start + m.term.length, marker: m });
      }
    }
  }

  // 去重叠高亮（按起始位置排序，靠前者优先）
  spans.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const cleanSpans = [];
  let lastEnd = 0;
  for (const sp of spans) {
    if (sp.start >= lastEnd) {
      cleanSpans.push(sp);
      lastEnd = sp.end;
    }
  }

  insertions.sort((a, b) => a.pos - b.pos);

  // 合并切分点输出线性片段
  const segments = [];
  let cursor = 0;
  let insIdx = 0;

  const flushInsertionsUpTo = (limitPos) => {
    while (insIdx < insertions.length && insertions[insIdx].pos <= limitPos) {
      const targetPos = insertions[insIdx].pos;
      if (targetPos > cursor) {
        segments.push({ type: 'text', text: text.slice(cursor, targetPos) });
        cursor = targetPos;
      }
      segments.push({ type: 'implicit_break', marker: insertions[insIdx].marker });
      insIdx += 1;
    }
  };

  for (const sp of cleanSpans) {
    flushInsertionsUpTo(sp.start);
    if (sp.start > cursor) {
      segments.push({ type: 'text', text: text.slice(cursor, sp.start) });
    }
    segments.push({
      type: 'marker',
      text: text.slice(sp.start, sp.end),
      marker: sp.marker,
    });
    cursor = sp.end;
  }

  flushInsertionsUpTo(text.length);
  if (cursor < text.length) {
    segments.push({ type: 'text', text: text.slice(cursor) });
  }
  return segments;
}

/**
 * 兼容已录入但暂无 keySentences 的论点块（无需重新解析已入库文章）：
 * 仅当 block.keySentences 为空且正文长度 <= 70 字时，按 block.stage 自动兜底整句高亮：
 * - 总论点 / 归结主旨 → main_thesis（主论）
 * - 分论点 / 立论阐发 → sub_thesis（分论）
 * 超长段落（> 70 字）不强行整段涂色，避免误亮举例句。
 */
export function resolveEffectiveKeySentences(block = {}) {
  const explicit = normalizeKeySentences(block?.keySentences);
  if (explicit.length > 0) return explicit;
  const rawStage = stripParagraphPrefix(String(block?.stage || '').trim());
  const normStage = normalizeStageRole(rawStage);
  const text = String(block?.text || '').trim();
  if (!text || text.length > SHORT_THESIS_FALLBACK_MAX_LEN) return [];
  // 先判断分论兜底（兼容旧值「分论点」「立论阐发」与新值「分论」），再判断主论兜底（兼容旧值「总论点」「归结主旨」与新值「立论」「归结」）
  if (SUB_THESIS_FALLBACK_STAGES.has(rawStage) || SUB_THESIS_FALLBACK_STAGES.has(normStage)) {
    return [{
      id: `ks_fb_${block?.id || 'sub'}`,
      role: 'sub_thesis',
      quote: text,
      note: String(block?.summary || normStage || rawStage).trim(),
    }];
  }
  if (MAIN_THESIS_FALLBACK_STAGES.has(rawStage) || MAIN_THESIS_FALLBACK_STAGES.has(normStage)) {
    return [{
      id: `ks_fb_${block?.id || 'main'}`,
      role: 'main_thesis',
      quote: text,
      note: String(block?.summary || normStage || rawStage).trim(),
    }];
  }
  return [];
}

const IGNORABLE_QUOTE_CHAR_RE = /[\s，。；：、！？“”‘’「」『』（）()《》.,;:!?"'—–-]/;
const SENTENCE_END_PUNCT_RE = /^[。！？；.!?]$/;
const CLOSING_QUOTE_PUNCT_RE = /^[”’」』]$/;

function stripIgnorableWithMap(str) {
  let stripped = '';
  const origIndices = [];
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (IGNORABLE_QUOTE_CHAR_RE.test(ch)) continue;
    stripped += ch;
    origIndices.push(i);
  }
  return { stripped, origIndices };
}

function findKeySentenceSpan(text, rawQuote) {
  const quote = String(rawQuote || '');
  if (!quote) return null;
  let idx = text.indexOf(quote);
  if (idx !== -1) return { start: idx, end: idx + quote.length };

  const trimmed = quote.trim();
  if (!trimmed) return null;
  idx = text.indexOf(trimmed);
  if (idx !== -1) return { start: idx, end: idx + trimmed.length };

  // 容错定位：忽略空白与常见中英文标点，做纯正文字符序列严格匹配并映射回原串起止下标
  const { stripped: strippedQuote } = stripIgnorableWithMap(trimmed);
  if (strippedQuote.length < 2) return null;
  const { stripped: strippedText, origIndices } = stripIgnorableWithMap(text);
  const hit = strippedText.indexOf(strippedQuote);
  if (hit === -1) return null;

  const start = origIndices[hit];
  let end = origIndices[hit + strippedQuote.length - 1] + 1;
  // 若原句末尾紧跟句末标点（如 。！？；），一并纳入整句高亮范围
  if (end < text.length && SENTENCE_END_PUNCT_RE.test(text[end])) {
    end += 1;
  }
  if (end < text.length && CLOSING_QUOTE_PUNCT_RE.test(text[end]) && CLOSING_QUOTE_PUNCT_RE.test(trimmed[trimmed.length - 1] || '')) {
    end += 1;
  }
  return { start, end };
}

/**
 * 在整段原文中定位每个 marker 的真实位置，并按第一层片段范围 [segStart, segEnd) 精确归属，
 * 避免跨段传入时退化 indexOf 误伤其他句子里的同字实词，同时保证跨边界的 △ 与 context 完整不丢。
 */
function scopeMarkersToLayerSegment(fullText, segStart, segEnd, markers, activeSet, isFirstSeg) {
  const segText = fullText.slice(segStart, segEnd);
  const scoped = [];

  for (const m of Array.isArray(markers) ? markers : []) {
    if (!m || !activeSet.has(m.category)) continue;
    if (m.category === 'implicit_break') {
      let pos = -1;
      if (m.afterText) {
        const idx = fullText.indexOf(m.afterText);
        if (idx !== -1) pos = idx + m.afterText.length;
      }
      if (pos === -1 && m.beforeText) {
        const idx = fullText.indexOf(m.beforeText);
        if (idx !== -1) pos = idx;
      }
      if (pos < 0 || pos > fullText.length) continue;
      // 句缝位置唯一归属：左开右闭 (segStart, segEnd]，仅首个片段允许 pos === 0
      const belongsHere = isFirstSeg ? (pos >= segStart && pos <= segEnd) : (pos > segStart && pos <= segEnd);
      if (!belongsHere) continue;

      const relPos = pos - segStart;
      let nextAfter = m.afterText || '';
      let nextBefore = m.beforeText || '';
      if (nextAfter && segText.indexOf(nextAfter) === -1) {
        nextAfter = segText.slice(Math.max(0, relPos - Math.max(nextAfter.length, 4)), relPos);
      }
      if (!nextAfter && nextBefore && segText.indexOf(nextBefore) === -1) {
        nextBefore = segText.slice(relPos, Math.min(segText.length, relPos + Math.max(nextBefore.length, 4)));
      }
      if (!nextAfter && !nextBefore && relPos === 0 && segText.length > 0) {
        nextBefore = segText.slice(0, Math.min(4, segText.length));
      }
      scoped.push({ ...m, afterText: nextAfter, beforeText: nextBefore });
    } else {
      let start = -1;
      if (m.context) {
        const ctxIdx = fullText.indexOf(m.context);
        if (ctxIdx !== -1) {
          const innerIdx = m.context.indexOf(m.term);
          if (innerIdx !== -1) start = ctxIdx + innerIdx;
        }
      }
      if (start === -1) start = fullText.indexOf(m.term);
      if (start === -1) continue;
      const end = start + m.term.length;
      if (start < segStart || end > segEnd) continue;

      let nextContext = m.context || '';
      if (nextContext && segText.indexOf(nextContext) === -1) {
        // 若 context 跨越整句高亮边界，截取片段内包含该词的局部上下文继续精准锚定
        const relStart = start - segStart;
        const relEnd = end - segStart;
        const ctxStart = Math.max(0, relStart - 2);
        const ctxEnd = Math.min(segText.length, relEnd + 2);
        nextContext = segText.slice(ctxStart, ctxEnd);
      }
      scoped.push({ ...m, context: nextContext });
    }
  }
  return scoped;
}

/**
 * 两层嵌套切分引擎：
 * - 第一层（整句层）：showThesisSentences 开启时按 keySentences.quote 精确定位中心论点/分论点整句（去重叠）；
 * - 第二层（词级层）：对第一层每个普通片段与 sentence_highlight 片段内部调用 buildAnnotatedSegments，
 *   确保整句内部嵌套的 5 类标志词与 △ 隐性断点全部完整保留。
 */
export function buildLayeredAnnotatedSegments(
  text = '',
  keySentences = [],
  markers = [],
  options = {}
) {
  if (!text) return [];
  const showThesisSentences = options.showThesisSentences !== false;
  const rawCats = options.activeCategories ?? options.activeMarkerCategories ?? new Set();
  const activeSet = rawCats instanceof Set
    ? rawCats
    : new Set(Array.isArray(rawCats) ? rawCats : []);

  if (!showThesisSentences) {
    return [{
      type: 'plain',
      text,
      children: buildAnnotatedSegments(text, markers, activeSet),
    }];
  }

  const explicitKs = normalizeKeySentences(keySentences);
  const normalizedKs = explicitKs.length > 0
    ? explicitKs
    : (options.stage || options.blockStage
        ? resolveEffectiveKeySentences({
            id: options.blockId || 'blk',
            stage: options.stage || options.blockStage,
            summary: options.blockSummary || '',
            text,
            keySentences: [],
          })
        : []);
  const rawSpans = [];
  for (const ks of normalizedKs) {
    const loc = findKeySentenceSpan(text, ks.quote);
    if (loc && loc.end > loc.start) {
      rawSpans.push({ start: loc.start, end: loc.end, keySentence: ks });
    }
  }

  if (rawSpans.length === 0) {
    return [{
      type: 'plain',
      text,
      children: buildAnnotatedSegments(text, markers, activeSet),
    }];
  }

  // 按起始位置升序、同起点按长句优先去重叠
  rawSpans.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const cleanSpans = [];
  let lastEnd = 0;
  for (const sp of rawSpans) {
    if (sp.start >= lastEnd) {
      cleanSpans.push(sp);
      lastEnd = sp.end;
    }
  }

  const layer1 = [];
  let cursor = 0;
  for (const sp of cleanSpans) {
    if (sp.start > cursor) {
      layer1.push({ type: 'plain', start: cursor, end: sp.start });
    }
    layer1.push({
      type: 'sentence_highlight',
      role: sp.keySentence.role,
      keySentence: sp.keySentence,
      start: sp.start,
      end: sp.end,
    });
    cursor = sp.end;
  }
  if (cursor < text.length) {
    layer1.push({ type: 'plain', start: cursor, end: text.length });
  }

  return layer1.map((seg, idx) => {
    const segText = text.slice(seg.start, seg.end);
    const scopedMarkers = scopeMarkersToLayerSegment(text, seg.start, seg.end, markers, activeSet, idx === 0);
    const children = buildAnnotatedSegments(segText, scopedMarkers, activeSet);
    if (seg.type === 'sentence_highlight') {
      return {
        type: 'sentence_highlight',
        role: seg.role,
        keySentence: seg.keySentence,
        text: segText,
        children,
      };
    }
    return {
      type: 'plain',
      text: segText,
      children,
    };
  });
}

const ORDERED_MARKER_CAT_KEYS = Object.freeze([
  'time_office',
  'thesis_tone',
  'transition',
  'scene_to_arg',
  'implicit_break',
]);

/**
 * 动态检测当前篇目（单篇或多材料）实际存在且可有效定位的标志词/论点句/△类别：
 * - 按固定展示顺序检查 5 类（time_office / thesis_tone / transition / scene_to_arg / implicit_break）；
 * - 仅纳入 buildAnnotatedSegments 实际产出高亮或 △ 的类别；
 * - 对 thesis_tone，只要存在有效词级标记或可定位的 keySentences 论点句即纳入；
 * - 没有的类别一律省略，全无则返回 []。
 */
export function getAvailableMarkerCategories(analysisInput) {
  if (!analysisInput || typeof analysisInput !== 'object') return [];
  const analysis = analysisInput.analysisV3 && typeof analysisInput.analysisV3 === 'object'
    ? analysisInput.analysisV3
    : analysisInput;

  const isMulti = analysis.genre === 'multi'
    || (Array.isArray(analysis.materials) && analysis.materials.length >= 2);

  const allBlocks = isMulti
    ? (Array.isArray(analysis.materials) ? analysis.materials : []).flatMap((m) =>
        repairBlockBoundaryPunctuation(Array.isArray(m?.blocks) ? m.blocks : [])
      )
    : repairBlockBoundaryPunctuation(Array.isArray(analysis.blocks) ? analysis.blocks : []);

  if (!allBlocks.length) return [];

  const allCatsSet = new Set(ORDERED_MARKER_CAT_KEYS);
  const present = new Set();

  for (const blk of allBlocks) {
    if (!blk || !blk.text) continue;
    const inlineSegs = buildAnnotatedSegments(blk.text, blk.markers, allCatsSet);
    for (const seg of inlineSegs) {
      if (seg.type === 'implicit_break') {
        present.add('implicit_break');
      } else if (seg.type === 'marker' && seg.marker?.category) {
        present.add(seg.marker.category);
      }
    }

    if (!present.has('thesis_tone')) {
      const effectiveKs = resolveEffectiveKeySentences(blk);
      if (effectiveKs.length > 0) {
        const layered = buildLayeredAnnotatedSegments(blk.text, effectiveKs, [], {
          showThesisSentences: true,
          activeCategories: new Set(),
        });
        if (layered.some((s) => s.type === 'sentence_highlight')) {
          present.add('thesis_tone');
        }
      }
    }
  }

  return ORDERED_MARKER_CAT_KEYS.filter((k) => present.has(k));
}

/**
 * 将 V3 单元（layout === 'graph'）转换为现有网图渲染器兼容的 { layout, nodes, edges }，
 * 自动按 DAG 拓扑层级与 branchGroup 排布行列，并列/对立节点自动横向分叉。
 */
const PARA_PREFIX_RE = /^(?:【\s*)?第\s*[0-9一二三四五六七八九十百]+\s*段\s*(?:[·・:：\-—–\s]+|】\s*)*/;

/** 剥离标题或阶段微标中被 AI 拼入的「第X段 · 」「【第X段 · xxx】」段落编号前缀 */
export function stripParagraphPrefix(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '';
  const bracketed = s.match(/^【\s*第\s*[0-9一二三四五六七八九十百]+\s*段\s*(?:[·・:：\-—–\s]+([^】]+))?\s*】$/);
  if (bracketed) return String(bracketed[1] || '').trim();
  return s.replace(PARA_PREFIX_RE, '').trim();
}

export function buildV3GraphData(unit = {}) {
  if (unit?.legacyGraph && Array.isArray(unit.legacyGraph.nodes) && unit.legacyGraph.nodes.length) {
    return unit.legacyGraph;
  }
  const blocks = Array.isArray(unit?.blocks) ? unit.blocks : [];
  if (!blocks.length) return null;
  const edges = sanitizeEdges(blocks, unit.edges);

  const inMap = new Map(blocks.map((b) => [b.id, []]));
  const outMap = new Map(blocks.map((b) => [b.id, []]));
  for (const e of edges) {
    outMap.get(e.from)?.push(e);
    inMap.get(e.to)?.push(e);
  }

  // 计算拓扑行号（最长前驱深度）
  const rowOf = new Map();
  const visiting = new Set();
  const calcRow = (id, fallbackIdx) => {
    if (rowOf.has(id)) return rowOf.get(id);
    if (visiting.has(id)) return fallbackIdx;
    visiting.add(id);
    const preds = inMap.get(id) || [];
    let r = 0;
    if (preds.length) {
      r = Math.max(...preds.map((e) => calcRow(e.from, 0) + 1));
    }
    visiting.delete(id);
    rowOf.set(id, r);
    return r;
  };

  // 若无边但有显式 branchGroup，把同一 branchGroup 放同一层或按分支分组并列
  const hasAnyEdges = edges.length > 0;
  blocks.forEach((b, i) => {
    if (hasAnyEdges) {
      calcRow(b.id, i);
    } else if (b.branchGroup) {
      rowOf.set(b.id, 1);
    } else {
      rowOf.set(b.id, i === 0 ? 0 : 2);
    }
  });

  // 按 row 归组并分配 col
  const byRow = new Map();
  blocks.forEach((b, idx) => {
    const r = rowOf.get(b.id) ?? idx;
    if (!byRow.has(r)) byRow.set(r, []);
    byRow.get(r).push({ block: b, idx });
  });

  const stageTone = (stage = '') => {
    const s = normalizeStageRole(stage);
    if (AMBER_STAGE_ROLES.has(s)) return 'amber';
    if (['立论', '归结', '结局', '评点'].includes(s)) return 'green';
    return 'neutral';
  };

  const stageBadgeTone = (stage = '') => {
    const s = normalizeStageRole(stage);
    return AMBER_STAGE_ROLES.has(s) ? 'amber' : 'mint';
  };

  const graphNodes = [];
  const sortedRows = [...byRow.keys()].sort((a, b) => a - b);
  sortedRows.forEach((rKey, normalizedRow) => {
    const items = byRow.get(rKey) || [];
    items.forEach(({ block: b, idx }, colIdx) => {
      const cleanStage = normalizeStageRole(b.stage || '');
      const cleanTitle = stripParagraphPrefix(b.title || `块${idx + 1}`) || `块${idx + 1}`;
      graphNodes.push({
        id: b.id,
        blockId: b.id,
        paraIndex: Number.isInteger(b.paraIdx) ? b.paraIdx + 1 : idx + 1,
        role: cleanStage,
        stage: cleanStage,
        stageTone: stageBadgeTone(cleanStage),
        title: cleanTitle,
        summary: String(b.summary || '').trim(),
        crossRef: b.crossRef || null,
        tone: stageTone(cleanStage),
        row: normalizedRow,
        col: colIdx,
      });
    });
  });

  const nodeRowMap = new Map(graphNodes.map((n) => [n.id, n.row]));
  const graphEdges = edges.map((e) => {
    const rel = normalizeEdgeRelation(e.relation);
    const sameRow = nodeRowMap.get(e.from) === nodeRowMap.get(e.to);
    const isAmber = AMBER_EDGE_RELATIONS.has(rel);
    return {
      from: e.from,
      to: e.to,
      relation: rel,
      tone: isAmber ? 'amber' : 'mint',
      style: sameRow || isAmber ? 'dashed' : 'solid',
    };
  });

  return {
    layout: unit.argType || 'total_parallel',
    nodes: graphNodes,
    edges: graphEdges,
  };
}

/** 判断节点角色微标是否与相邻边关系文字完全重复（新 10/14 词表已正交，保留此函数防异常输入） */
export function isStageDuplicateOfEdge(stage = '', edgeRel = '') {
  const s = normalizeStageRole(stage);
  const r = normalizeEdgeRelation(edgeRel);
  if (!s || !r) return false;
  return s === r;
}

/**
 * 计算 chain 简洁链路视图中每个节点与箭头的展示标签（14 项边关系 + 10 项卡片角色正交版）：
 * 1. 「顺承」（含时间顺接、普通一问一答）仅画居中细竖线与小箭头 ↓，arrowLabel 为空；
 * 2. 其余 13 项边关系在细竖线中央显示淡彩胶囊：转折/让步/对比/破立 → amber（暖琥珀），其余 9 项 → mint（薄荷森绿）；
 * 3. 卡片角色经 normalizeStageRole 归一为 10 项职责词：转折点/反驳 → amber，其余 8 项 → mint。
 */
export function resolveChainDisplayItems(blocks = [], edges = []) {
  const list = Array.isArray(blocks) ? blocks : [];
  const edgeList = Array.isArray(edges) ? edges : [];
  const edgeByFromTo = new Map();
  const edgeByFrom = new Map();
  edgeList.forEach((e) => {
    if (!e || !e.from || !e.to) return;
    const rel = normalizeEdgeRelation(e.relation);
    edgeByFromTo.set(`${e.from}->${e.to}`, rel);
    if (!edgeByFrom.has(e.from)) edgeByFrom.set(e.from, { ...e, relation: rel });
  });

  return list.map((blk, idx) => {
    const stageText = normalizeStageRole(blk?.stage || '');
    const stageTone = AMBER_STAGE_ROLES.has(stageText) ? 'amber' : 'mint';

    let rawEdgeRel = '';
    let arrowLabel = '';
    let arrowTone = 'mint';
    if (idx < list.length - 1) {
      const nextBlk = list[idx + 1];
      rawEdgeRel = edgeByFromTo.get(`${blk.id}->${nextBlk.id}`) || edgeByFrom.get(blk.id)?.relation || '顺承';
      arrowLabel = rawEdgeRel === '顺承' ? '' : rawEdgeRel;
      arrowTone = AMBER_EDGE_RELATIONS.has(arrowLabel) ? 'amber' : 'mint';
    }

    return {
      block: blk,
      stageText,
      stageTone,
      arrowLabel,
      arrowTone,
      rawEdgeRel,
    };
  });
}

/**
 * 细粒度「不熟汇总」聚合统计（仅允许 marker / slice / multi 三类，禁止整篇标记）
 */
export function aggregateBookmarks(bookmarks = []) {
  const valid = (Array.isArray(bookmarks) ? bookmarks : []).filter(
    (b) => b && BOOKMARK_CATEGORIES[b.category] && !b.mastered
  );
  const byCategory = { marker: [], slice: [], multi: [] };
  const freqMap = new Map();

  for (const item of valid) {
    byCategory[item.category].push(item);
    const aggKey = item.aggTag || item.reason || BOOKMARK_CATEGORIES[item.category];
    freqMap.set(aggKey, (freqMap.get(aggKey) || 0) + 1);
  }

  const topTags = [...freqMap.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  return {
    total: valid.length,
    byCategory,
    topTags,
  };
}

/**
 * 一键导出不熟汇总为 Markdown（适合粘贴到 Notion / Logseq / flomo）
 * 支持可选传入 passagesLookup（Map 或数组），自动将历史多材料篇目出处补全为双/多材料标题。
 */
export function exportBookmarksToMarkdown(bookmarks = [], passagesLookup = null) {
  const passageMap = passagesLookup instanceof Map
    ? passagesLookup
    : Array.isArray(passagesLookup)
      ? new Map(passagesLookup.filter((p) => p && p.id).map((p) => [p.id, p]))
      : null;

  const { total, byCategory, topTags } = aggregateBookmarks(bookmarks);
  const lines = [
    `# 文言文不熟标记汇总（共 ${total} 项）`,
    '',
    topTags.length
      ? `> 高频薄弱点：${topTags.map((t) => `${t.label} ×${t.count}`).join(' ｜ ')}`
      : '> 暂无高频聚合项',
    '',
  ];

  const sections = [
    ['marker', '## 一、标志词与 △ 断点'],
    ['slice', '## 二、切分与逻辑弱点'],
    ['multi', '## 三、多材关系弱点'],
  ];

  for (const [key, heading] of sections) {
    const list = byCategory[key];
    if (!list.length) continue;
    lines.push(heading, '');
    for (const item of list) {
      const tag = item.aggTag ? `【${item.aggTag}】` : '';
      const reason = item.reason ? `（${item.reason}）` : '';
      const matchedPassage = passageMap && item.passageId ? passageMap.get(item.passageId) : null;
      const resolvedTitle = matchedPassage
        ? formatClassicalDisplayTitle(matchedPassage, item.passageTitle || '')
        : (item.analysisV3 || Array.isArray(item.materials)
            ? formatClassicalDisplayTitle(item, item.passageTitle || '')
            : stripAuthorAndEra(item.passageTitle || ''));
      const source = resolvedTitle ? ` — *${resolvedTitle}*` : '';
      lines.push(`- ${tag}**${item.excerpt || item.title}**${reason}${source}`);
      if (item.conclusion) lines.push(`  - 结论：${item.conclusion}`);
      if (item.note) lines.push(`  - 自注：${item.note}`);
    }
    lines.push('');
  }
  return lines.join('\n').trim() + '\n';
}

/* ---------------------- 细粒度不熟标记本地持久化（3 类白名单，禁整篇） ---------------------- */

function resolveBookmarkStorage(storage) {
  if (storage) return storage;
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

export function loadClassicalBookmarks(storage) {
  const store = resolveBookmarkStorage(storage);
  if (!store) return [];
  try {
    const parsed = JSON.parse(store.getItem(CLASSICAL_BOOKMARKS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((b) => b && typeof b === 'object' && BOOKMARK_CATEGORIES[b.category]);
  } catch {
    return [];
  }
}

export function saveClassicalBookmarks(bookmarks = [], storage, { silent = false } = {}) {
  const store = resolveBookmarkStorage(storage);
  if (!store) return false;
  const clean = (Array.isArray(bookmarks) ? bookmarks : []).filter(
    (b) => b && typeof b === 'object' && BOOKMARK_CATEGORIES[b.category]
  );
  try {
    store.setItem(CLASSICAL_BOOKMARKS_KEY, JSON.stringify(clean));
    if (!silent && !storage) {
      bus.emit('chineseStudy:changed', { kind: 'classicalBookmarks' });
      bus.emit('db:classical-changed', { kind: 'classicalBookmarks' });
    }
    return true;
  } catch {
    return false;
  }
}

export function upsertClassicalBookmark(input = {}, storage) {
  if (!input || !BOOKMARK_CATEGORIES[input.category]) {
    throw new Error('仅支持 marker / slice / multi 三类细粒度不熟标记');
  }
  const list = loadClassicalBookmarks(storage);
  const now = Date.now();
  const reason = BOOKMARK_REASONS.has(input.reason) ? input.reason : '';
  const targetKey = String(input.targetKey || '').trim();
  const existingIdx = targetKey
    ? list.findIndex((b) => b.targetKey === targetKey)
    : (input.id ? list.findIndex((b) => b.id === input.id) : -1);

  const record = {
    id: existingIdx >= 0 ? list[existingIdx].id : (input.id || `clbm-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
    targetKey,
    category: input.category,
    passageId: String(input.passageId || '').trim(),
    passageTitle: String(input.passageTitle || '').trim(),
    materialId: String(input.materialId || '').trim(),
    blockId: String(input.blockId || '').trim(),
    title: String(input.title || '').trim(),
    excerpt: String(input.excerpt || '').trim(),
    conclusion: String(input.conclusion || '').trim(),
    aggTag: String(input.aggTag || '').trim(),
    reason,
    note: String(input.note || '').trim(),
    mastered: Boolean(input.mastered),
    createdAt: existingIdx >= 0 ? (list[existingIdx].createdAt || now) : now,
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    list[existingIdx] = record;
  } else {
    list.unshift(record);
  }
  saveClassicalBookmarks(list, storage);
  return { record, list };
}

export function markClassicalBookmarkMastered(id, mastered = true, storage) {
  const list = loadClassicalBookmarks(storage);
  const idx = list.findIndex((b) => b.id === id);
  if (idx < 0) return { ok: false, list };
  list[idx] = { ...list[idx], mastered: Boolean(mastered), updatedAt: Date.now() };
  saveClassicalBookmarks(list, storage);
  return { ok: true, record: list[idx], list };
}

export function removeClassicalBookmark(idOrTargetKey, storage) {
  const list = loadClassicalBookmarks(storage);
  const next = list.filter((b) => b.id !== idOrTargetKey && b.targetKey !== idOrTargetKey);
  saveClassicalBookmarks(next, storage);
  return { removed: next.length !== list.length, list: next };
}
