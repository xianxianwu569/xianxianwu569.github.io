/**
 * 文言文红灯区排雷与自适应闪卡速刷引擎
 * - 过滤白区：忽略人名、地名、专有名词及不影响主干理解的形容词/副词同义替换
 * - 锁定三类红灯区：核心实词 / 语法与逻辑反转 / 词类活用（严格禁表格）
 * - 复习节奏：当天快刷（Day 0）→ 第 1 天 → 第 3 天（秒懂直跳第 15 天；卡壳则走第 7 天和第 15 天）
 */
import { db } from './db.js';
import { bus } from './bus.js';
import { enrollToFourRoundReview, applyReviewStatus } from './review-enroll.js';
import { DAY, startOfDay, fmtDate } from './review.js';
import { buildSnapshot, SNAPSHOT_KEY } from './review-snapshot.js';
import { compressImage } from './image-utils.js';
import {
  CLASSICAL_ARGUMENT_STRUCTURES,
  CLASSICAL_GENRES,
  normalizeClassicalStructureType,
  getClassicalStructureMeta,
  normalizeClassicalGenre,
  normalizeClassicalBadge,
} from './taxonomy-dictionary.js';
import { parseTolerantJson } from './safe-json.js';

/** 文言文 AI 精读「套话黑名单」：全仓统一单一真源 */
export const CLASSICAL_CLICHE_BLACKLIST = Object.freeze([
  '开篇定调',
  '承上启下',
  '深化主旨',
  '首尾呼应',
  '层层递进',
  '凸显形象',
  '引出下文',
  '总结全文',
  '交代背景',
]);

/** 文言文真实语义有向图允许的关系边枚举 */
export const CLASSICAL_GRAPH_RELATIONS = Object.freeze([
  '因果',
  '转折',
  '递进',
  '对比',
  '并列',
  '映衬',
  '伏笔',
]);

export const CLASSICAL_OFFSETS = [1, 3, 7, 15];
export const CLASSICAL_TOTAL_ROUNDS = 4;

export const RED_CATEGORIES = [
  {
    key: 'shici',
    label: '核心实词',
    short: '核心实词',
    dot: '红灯 ①',
    tone: 'red',
    desc: '容易产生“意料之外”误解的高频动词或实词',
  },
  {
    key: 'syntax',
    label: '语法与逻辑反转',
    short: '语法反转',
    dot: '红灯 ②',
    tone: 'amber',
    desc: '导致主谓错位、句子方向反转的倒装、被动、省略等特殊句式',
  },
  {
    key: 'huoyong',
    label: '词类活用',
    short: '词类活用',
    dot: '红灯 ③',
    tone: 'plum',
    desc: '所有“身份造假”的活用现象（名作动、使动、意动、名作状等）',
  },
];

export const RED_CAT_MAP = Object.fromEntries(RED_CATEGORIES.map((c) => [c.key, c]));

export function normalizeCategory(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'xuci' || s.includes('虚词')) return 'xuci';
  if (s === 'shici' || s.includes('实词') || s.includes('动词')) return 'shici';
  if (s === 'syntax' || s.includes('语法') || s.includes('句式') || s.includes('反转') || s.includes('倒装') || s.includes('省略') || s.includes('被动')) return 'syntax';
  if (s === 'huoyong' || s.includes('活用') || s.includes('造假') || s.includes('使动') || s.includes('意动')) return 'huoyong';
  return 'shici';
}

/** 提取材料尾部出处作为标题（优先从文末倒序取 `选自……《XXX》`，如 `（选自欧阳修《琴说》，有删改）` → `《琴说》`） */
function extractMaterialTitleFromText(text, fallback = '') {
  const s = String(text || '').trim();
  const lines = s.split('\n').map((l) => l.trim()).filter(Boolean);
  const tailLines = lines.slice(Math.max(0, lines.length - 4));
  for (let i = tailLines.length - 1; i >= 0; i--) {
    const ln = tailLines[i];
    const citeBook = ln.match(/(?:节选|摘编|改编|精选|摘|选|出)\s*自[^《\n]{0,20}《([^》\n]{2,32})》/);
    if (citeBook && citeBook[1]) return `《${citeBook[1].trim()}》`;
    const authorBook = ln.match(/[（(][^）)\n]{0,16}《([^》\n]{2,32})》[^）)\n]{0,16}[）)]/);
    if (authorBook && authorBook[1]) return `《${authorBook[1].trim()}》`;
  }
  const srcMatches = [...s.matchAll(/[（(]\s*(?:节?选自|摘编自|摘自|出自)\s*([^）)\n]{2,40})[）)]/g)];
  if (srcMatches.length) {
    const last = String(srcMatches[srcMatches.length - 1][1] || '').trim();
    const innerBook = last.match(/《([^》\n]{2,32})》/);
    if (innerBook && innerBook[1]) return `《${innerBook[1].trim()}》`;
    if (last) return last;
  }
  const bookMatches = [...s.matchAll(/《([^》\n]{2,28})》/g)];
  if (bookMatches.length) {
    return bookMatches[bookMatches.length - 1][0].trim();
  }
  return String(fallback || '').trim();
}

/** 识别行首多材料标记，返回 { family, label, rest } 或 null */
function matchClassicalMaterialHeader(line) {
  const s = String(line || '').trim();
  if (!s) return null;
  // 1. 材料一 / 材料二 / 材料三 / 材料四
  let m = s.match(/^(?:[#>*\s]*)?(材料[一二三四五六七八九十\d]+)\s*[:：、.\s]?(.*)$/);
  if (m) return { family: 'material', label: m[1].trim(), rest: (m[2] || '').trim() };

  // 2. 文本一 / 文本二 / 文本三
  m = s.match(/^(?:[#>*\s]*)?(文本[一二三四五六七八九十\d]+)\s*[:：、.\s]?(.*)$/);
  if (m) return { family: 'wenben', label: m[1].trim(), rest: (m[2] || '').trim() };

  // 3. 【甲】/【乙】 或 〔甲〕/〔乙〕 或 [甲]/[乙]
  m = s.match(/^(?:[#>*\s]*)?([【〔\[][甲乙丙丁戊][】〕\]])\s*[:：、.\s]?(.*)$/);
  if (m) return { family: 'jia_bracket', label: m[1].trim(), rest: (m[2] || '').trim() };

  // 4. （一）/（二） 或 (一)/(二)（排除行内长句，仅匹配纯标题或短前缀）
  m = s.match(/^(?:[#>*\s]*)?([（(][一二三四五][）)])\s*[:：、.\s]?(.*)$/);
  if (m && (m[2].length === 0 || m[2].length >= 6)) {
    return { family: 'paren_num', label: m[1].trim(), rest: (m[2] || '').trim() };
  }

  // 5. 独立成行的「甲」「乙」「丙」（如真题 OCR 中的裸标）
  m = s.match(/^([甲乙丙丁])\s*[:：]?$/);
  if (m) return { family: 'jia_bare', label: `【${m[1]}】`, rest: '' };

  return null;
}

/**
 * 文言文多材料边界自动切分器：
 * - 精准识别「材料一/材料二」「【甲】/【乙】」「〔甲〕/〔乙〕」「文本一/文本二」「（一）/（二）」及独立成行的「甲/乙」；
 * - 拆分为独立数组 `materials: [{ label, title, text }]`，绝不把材料二当成材料一续段合并；
 * - 单篇无多材料标记时返回单元素数组 `[{ label: '全文', title, text }]`。
 */
export function splitClassicalMaterials(rawText = '') {
  const cleaned = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!cleaned) return [];

  const lines = cleaned.split('\n');
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    const h = matchClassicalMaterialHeader(lines[i]);
    if (h) hits.push({ idx: i, ...h });
  }

  // 按 family 分组，寻找出现 >= 2 次的主导多材料标记家族
  const byFamily = new Map();
  for (const h of hits) {
    if (!byFamily.has(h.family)) byFamily.set(h.family, []);
    byFamily.get(h.family).push(h);
  }

  let primaryHits = null;
  for (const fam of ['material', 'jia_bracket', 'wenben', 'jia_bare', 'paren_num']) {
    const list = byFamily.get(fam);
    if (list && list.length >= 2) {
      primaryHits = list;
      break;
    }
  }

  if (!primaryHits) {
    return [
      {
        label: '全文',
        title: extractMaterialTitleFromText(cleaned, ''),
        text: cleaned,
      },
    ];
  }

  const out = [];
  for (let i = 0; i < primaryHits.length; i++) {
    const cur = primaryHits[i];
    const nextIdx = i + 1 < primaryHits.length ? primaryHits[i + 1].idx : lines.length;
    const bodyLines = [];
    if (cur.rest) bodyLines.push(cur.rest);
    for (let ln = cur.idx + 1; ln < nextIdx; ln++) {
      bodyLines.push(lines[ln]);
    }
    // 若最后一段末尾附带独立「【注】」行，保留在末篇原文中供 AI 识别但不单独拆篇
    const text = bodyLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!text) continue;
    out.push({
      label: cur.label,
      title: extractMaterialTitleFromText(text, cur.label),
      text,
    });
  }

  if (!out.length) {
    return [{ label: '全文', title: extractMaterialTitleFromText(cleaned, ''), text: cleaned }];
  }
  return out;
}

/**
 * 规范化 V2.1 论证结构卡片图数据（diagram）：
 * `{ layout, topNode, branches, transitionNode, bottomNode, sideOutline }`
 */
export function normalizeClassicalDiagram(rawDiagram, fallbackLayout = '') {
  if (!rawDiagram || typeof rawDiagram !== 'object') return null;
  const layout =
    normalizeClassicalStructureType(rawDiagram.layout || rawDiagram.structureType || fallbackLayout) ||
    'total_parallel';

  const normNode = (nd, fallbackPara = 1) => {
    if (!nd || typeof nd !== 'object') return null;
    const title = String(nd.title || nd.label || '').trim();
    const subtitle = String(nd.subtitle || nd.body || nd.desc || '').trim();
    const tag = String(nd.tag || nd.badge || '').trim();
    if (!title && !subtitle) return null;
    const pIdx = Number(nd.paraIndex);
    const paraIndex = Number.isFinite(pIdx) && pIdx >= 1 ? Math.round(pIdx) : fallbackPara;
    return { tag, title, subtitle, body: subtitle, paraIndex };
  };

  const topNode = normNode(rawDiagram.topNode, 1);
  const branches = (Array.isArray(rawDiagram.branches) ? rawDiagram.branches : [])
    .map((b, i) => normNode(b, i + 2))
    .filter(Boolean);
  const transitionNode = normNode(rawDiagram.transitionNode, Math.max(2, branches.length + 2));
  const bottomNode = normNode(rawDiagram.bottomNode, Math.max(2, branches.length + (transitionNode ? 3 : 2)));
  const sideOutline = (Array.isArray(rawDiagram.sideOutline) ? rawDiagram.sideOutline : [])
    .filter((it) => it && typeof it === 'object')
    .map((it) => ({
      tag: String(it.tag || it.mark || '').trim(),
      text: String(it.text || it.desc || it.label || '').trim(),
    }))
    .filter((it) => it.tag || it.text);

  if (!topNode && !branches.length && !bottomNode) return null;
  return { layout, topNode, branches, transitionNode, bottomNode, sideOutline };
}

/** 规范化 V2.1 中心论点对象 `{ quote, summary }`，兼容旧版纯字符串 */
export function normalizeClassicalThesis(rawThesis, fallbackSummary = '') {
  if (rawThesis && typeof rawThesis === 'object') {
    const quote = String(rawThesis.quote || rawThesis.text || '').trim();
    const summary = String(rawThesis.summary || rawThesis.desc || fallbackSummary || '').trim();
    return { quote, summary, text: quote || summary };
  }
  const str = String(rawThesis || '').trim();
  const sum = String(fallbackSummary || '').trim();
  return { quote: str, summary: sum || str, text: str || sum };
}

/** 规范化 V2.1 逐层分析与精确高亮数组（并强制重排 paraIndex 从 1 开始，杜绝材料二从第 5 段起算） */
export function normalizeClassicalLayersV21(rawLayers, structureType = '') {
  const meta = getClassicalStructureMeta(structureType);
  const defaultRoleLabels = meta?.roleLabels || ['分论点', '论证 / 论据', '逻辑枢纽'];
  const list = Array.isArray(rawLayers) ? rawLayers : [];

  return list
    .filter((ly) => ly && typeof ly === 'object')
    .map((ly, idx) => {
      const paraIndex = idx + 1;
      const heading = String(ly.heading || ly.title || '').trim();
      const roleLabel1 = String(ly.roleLabel1 || defaultRoleLabels[0] || '分论点').trim();
      const corePoint = String(ly.corePoint || ly.subThesis || ly.core || '').trim();
      const roleLabel2 = String(ly.roleLabel2 || defaultRoleLabels[1] || '论证 / 论据').trim();
      const method = String(ly.method || ly.argumentation || (typeof ly.hooks === 'string' ? ly.hooks : '') || '').trim();
      const roleLabel3 = String(ly.roleLabel3 || defaultRoleLabels[2] || '逻辑枢纽').trim();
      const hinge = String(ly.hinge || ly.sentenceLogic || '').trim();

      const hooksStr = ly.hooks === null || ly.hooks === undefined ? '' : String(ly.hooks).trim();
      const pitfallsStr = ly.pitfalls === null || ly.pitfalls === undefined ? '' : String(ly.pitfalls).trim();
      const hooks = hooksStr && hooksStr.toLowerCase() !== 'null' ? hooksStr : null;
      const pitfalls = pitfallsStr && pitfallsStr.toLowerCase() !== 'null' ? pitfallsStr : null;

      // V2.1 highlights[]（兼容旧版 sentences[]）
      const rawHighlights = Array.isArray(ly.highlights) && ly.highlights.length
        ? ly.highlights
        : (Array.isArray(ly.sentences) ? ly.sentences : []);
      const highlights = rawHighlights
        .filter((hl) => hl && typeof hl === 'object' && String(hl.quote || hl.text || '').trim())
        .map((hl, hIdx) => {
          const rawRole = String(hl.role || 'normal').trim();
          const role = ['thesis', 'subThesis', 'evidence', 'hinge', 'conclusion', 'normal'].includes(rawRole)
            ? rawRole
            : 'normal';
          const defaultField = role === 'evidence' ? 'method' : role === 'hinge' ? 'hinge' : 'corePoint';
          const targetField = ['corePoint', 'method', 'hinge'].includes(hl.targetField)
            ? hl.targetField
            : defaultField;
          const isSkeleton = typeof hl.isSkeleton === 'boolean'
            ? hl.isSkeleton
            : typeof hl.isCoreSkeleton === 'boolean'
              ? hl.isCoreSkeleton
              : (role === 'thesis' || role === 'subThesis' || role === 'conclusion');
          const tag = String(hl.tag || hl.linkCapsule || hl.label || '').trim();
          return {
            id: String(hl.id || `p${paraIndex}-h${hIdx + 1}`).trim(),
            quote: String(hl.quote || hl.text || '').trim(),
            role,
            tag,
            targetField,
            isSkeleton,
          };
        });

      // 保持旧版 sentences[] 兼容字段
      const sentences = highlights.map((hl) => ({
        quote: hl.quote,
        role: hl.role === 'subThesis' || hl.role === 'conclusion' ? 'thesis' : hl.role,
        linkCapsule: hl.tag,
        isCoreSkeleton: hl.isSkeleton,
        skeletonPrefix: hl.isSkeleton && hl.tag ? `【${hl.tag}】` : '',
        skeletonCapsule: hl.isSkeleton ? hl.tag : '',
      }));

      return {
        paraIndex,
        heading,
        title: heading,
        roleLabel1,
        corePoint,
        roleLabel2,
        method,
        roleLabel3,
        hinge,
        // 旧字段兼容镜像
        core: corePoint,
        sentenceLogic: hinge,
        hooks,
        pitfalls,
        highlights,
        sentences,
      };
    });
}

/** V2.2 标准语文高亮类别归一化（兼容旧版 role 字段） */
export function normalizeClassicalHighlightCategory(raw) {
  const s = String(raw || '').trim();
  if (['thesis', 'subThesis', 'evidence', 'method', 'logicWord', 'conclusion'].includes(s)) return s;
  if (s === 'hinge' || s.includes('逻辑')) return 'logicWord';
  if (s.includes('论证') || s.includes('对比') || s.includes('比喻') || s.includes('假设')) return 'method';
  if (s.includes('论据') || s.includes('史例') || s.includes('事例') || s.includes('引证')) return 'evidence';
  if (s.includes('分论')) return 'subThesis';
  if (s.includes('归结') || s.includes('警示') || s.includes('讽') || s.includes('结论')) return 'conclusion';
  if (s.includes('总论') || s.includes('论点')) return 'thesis';
  return 'evidence';
}

/**
 * 规范化 V2.2 逐段原文与行内高亮数组 `paragraphs[]`：
 * - 强制重排 paraIndex 从 1 开始（杜绝材料二从第 5 段起算）；
 * - 若新协议 `paragraphs` 缺失但存在旧版 `layers`，平滑向下兼容适配为 V2.2 `paragraphs[]`。
 */
export function normalizeClassicalParagraphsV22(rawParagraphs, legacyLayers = []) {
  const srcList = Array.isArray(rawParagraphs) && rawParagraphs.length
    ? rawParagraphs
    : (Array.isArray(legacyLayers) ? legacyLayers : []);
  return srcList
    .filter((p) => p && typeof p === 'object')
    .map((p, idx) => {
      const paraIndex = idx + 1;
      const text = String(p.text || '').trim();
      const rawHls = Array.isArray(p.highlights) && p.highlights.length
        ? p.highlights
        : (Array.isArray(p.sentences) ? p.sentences : []);
      const highlights = rawHls
        .filter((hl) => hl && typeof hl === 'object' && String(hl.quote || hl.text || '').trim())
        .map((hl, hIdx) => {
          const category = normalizeClassicalHighlightCategory(hl.category || hl.role);
          const defaultBadgeMap = {
            thesis: '总论点',
            subThesis: '分论点',
            evidence: '论据·史例',
            method: '论证·分析',
            logicWord: '逻辑词',
            conclusion: '归结警示',
          };
          const badge = normalizeClassicalBadge(
            String(hl.badge || hl.tag || hl.linkCapsule || hl.label || defaultBadgeMap[category] || '').trim()
          ) || String(hl.badge || hl.tag || hl.linkCapsule || hl.label || defaultBadgeMap[category] || '').trim();
          return {
            id: String(hl.id || `p${paraIndex}-h${hIdx + 1}`).trim(),
            quote: String(hl.quote || hl.text || '').trim(),
            category,
            badge,
          };
        });
      return { paraIndex, text, highlights };
    });
}

/**
 * 规范化 V2.2 全篇结构网图 `graph`：
 * `{ layout, nodes: [{ id, paraIndex, role, title, summary, tone, row, col }], edges: [{ from, to, relation, style }] }`
 * - 若无 V2.2 `graph` 但有旧版 V2.1 `diagram`，自动无损适配为 V2.2 `graph`，确保旧存档渲染零白屏。
 */
export function normalizeClassicalGraphV22(rawGraph, fallbackLayout = '', legacyDiagram = null) {
  if (rawGraph && typeof rawGraph === 'object' && Array.isArray(rawGraph.nodes) && rawGraph.nodes.length) {
    const layout =
      normalizeClassicalStructureType(rawGraph.layout || rawGraph.structureType || fallbackLayout) ||
      'total_parallel';
    const nodes = [];
    const idSet = new Set();
    rawGraph.nodes.forEach((n, idx) => {
      if (!n || typeof n !== 'object') return;
      const id = String(n.id || `n${idx + 1}`).trim();
      if (!id || idSet.has(id)) return;
      const title = String(n.title || n.label || '').trim();
      const summary = String(n.summary || n.subtitle || n.body || '').trim();
      if (!title && !summary) return;
      idSet.add(id);
      const pIdx = Number(n.paraIndex);
      const paraIndex = Number.isFinite(pIdx) && pIdx >= 1 ? Math.round(pIdx) : idx + 1;
      const role = String(n.role || n.tag || `第${paraIndex}段`).trim();
      const rawTone = String(n.tone || '').trim();
      const tone = ['green', 'amber', 'neutral'].includes(rawTone)
        ? rawTone
        : (idx === 0 || idx === rawGraph.nodes.length - 1 ? 'green' : 'neutral');
      const row = Number.isFinite(Number(n.row)) ? Math.max(0, Math.round(Number(n.row))) : idx;
      const col = Number.isFinite(Number(n.col)) ? Math.max(0, Math.round(Number(n.col))) : 0;
      nodes.push({ id, paraIndex, role, title, summary, tone, row, col });
    });
    if (!nodes.length) return null;

    const edges = [];
    const seen = new Set();
    for (const e of Array.isArray(rawGraph.edges) ? rawGraph.edges : []) {
      if (!e || typeof e !== 'object') continue;
      const from = String(e.from || e.source || '').trim();
      const to = String(e.to || e.target || '').trim();
      if (!from || !to || from === to || !idSet.has(from) || !idSet.has(to)) continue;
      const relation = String(e.relation || e.label || '').trim();
      const style = e.style === 'dashed' ? 'dashed' : 'solid';
      const key = `${from}->${to}:${relation}:${style}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from, to, relation, style });
    }
    return { layout, nodes, edges };
  }

  // 向后兼容 V2.1 diagram 自动适配为 V2.2 graph
  const diag = normalizeClassicalDiagram(legacyDiagram, fallbackLayout);
  if (!diag) return null;
  const layout = diag.layout || 'total_parallel';
  const nodes = [];
  const edges = [];
  let row = 0;

  if (diag.topNode) {
    nodes.push({
      id: 'n-top',
      paraIndex: diag.topNode.paraIndex || 1,
      role: diag.topNode.tag || '提出总论点',
      title: diag.topNode.title || '总论点',
      summary: diag.topNode.subtitle || '',
      tone: layout === 'story_to_reason' ? 'amber' : 'green',
      row: row++,
      col: 0,
    });
  }

  const branchIds = [];
  if (diag.branches?.length) {
    if (layout === 'progressive') {
      diag.branches.forEach((b, i) => {
        const id = `n-b${i + 1}`;
        branchIds.push(id);
        const prevId = i === 0 ? (diag.topNode ? 'n-top' : '') : `n-b${i}`;
        nodes.push({
          id,
          paraIndex: b.paraIndex || i + 2,
          role: b.tag || `层进第${i + 2}步`,
          title: b.title || `第${b.paraIndex || i + 2}段`,
          summary: b.subtitle || b.body || '',
          tone: 'amber',
          row: row++,
          col: 0,
        });
        if (prevId) edges.push({ from: prevId, to: id, relation: '递进', style: 'solid' });
      });
    } else {
      const bRow = row++;
      diag.branches.forEach((b, i) => {
        const id = `n-b${i + 1}`;
        branchIds.push(id);
        nodes.push({
          id,
          paraIndex: b.paraIndex || i + 2,
          role: b.tag || `分论点${i + 1}`,
          title: b.title || `第${b.paraIndex || i + 2}段`,
          summary: b.subtitle || b.body || '',
          tone: 'amber',
          row: bRow,
          col: i,
        });
        if (diag.topNode) {
          edges.push({
            from: 'n-top',
            to: id,
            relation: layout === 'contrast' ? '对比展开' : layout === 'refute_establish' ? '总分' : '总分',
            style: 'solid',
          });
        }
      });
      if (branchIds.length >= 2) {
        for (let i = 0; i < branchIds.length - 1; i++) {
          edges.push({
            from: branchIds[i],
            to: branchIds[i + 1],
            relation: layout === 'contrast' ? '正反对比' : layout === 'refute_establish' ? '并列' : '并列',
            style: 'dashed',
          });
        }
      }
    }
  }

  let prevTailIds = branchIds.length
    ? (layout === 'progressive' ? [branchIds[branchIds.length - 1]] : branchIds)
    : (diag.topNode ? ['n-top'] : []);

  if (diag.transitionNode) {
    const tId = 'n-trans';
    nodes.push({
      id: tId,
      paraIndex: diag.transitionNode.paraIndex || Math.max(2, nodes.length + 1),
      role: diag.transitionNode.tag || (layout === 'story_to_reason' ? '由事入理' : '反面假设'),
      title: diag.transitionNode.title || '过渡推演',
      summary: diag.transitionNode.subtitle || '',
      tone: 'neutral',
      row: row++,
      col: 0,
    });
    prevTailIds.forEach((pid) => {
      edges.push({
        from: pid,
        to: tId,
        relation: layout === 'story_to_reason' ? '由事入理' : '因果推演',
        style: 'solid',
      });
    });
    prevTailIds = [tId];
  }

  if (diag.bottomNode) {
    const endId = 'n-bottom';
    nodes.push({
      id: endId,
      paraIndex: diag.bottomNode.paraIndex || Math.max(2, nodes.length),
      role: diag.bottomNode.tag || '归结警示',
      title: diag.bottomNode.title || '总结升华',
      summary: diag.bottomNode.subtitle || '',
      tone: 'green',
      row: row++,
      col: 0,
    });
    prevTailIds.forEach((pid) => {
      edges.push({
        from: pid,
        to: endId,
        relation: layout === 'refute_establish' ? '借古讽今' : '归结',
        style: 'solid',
      });
    });
  }

  return nodes.length ? { layout, nodes, edges } : null;
}

/**
 * V2.2 统一文言文 AI / 免 API 精读提示词（全仓唯一真源）
 * - 回归标准语文术语：彻底移除「排雷」「前后钩子」「句间咬合」等生造词；
 * - 严格按 5 大论证结构（总分并列 / 破立结合 / 正反对比 / 借事寓理 / 层进推因）深度拆解；
 * - 输出扁平无歧义 V2.2 JSON 契约（title / isArgumentative / structureType / paragraphs[] / graph / points[]）；
 * - 自动切分多材料，仅议论文拆论证结构入精读库，非议论文只抽核心词句活用（structure: null）。
 */
export function buildClassicalPrompt(rawText = '', { structureType = '' } = {}) {
  const extra = String(rawText || '').trim();
  const mats = splitClassicalMaterials(extra);
  const isMulti = mats.length > 1;
  const lockedMeta = getClassicalStructureMeta(structureType);

  const structureSpec = CLASSICAL_ARGUMENT_STRUCTURES.map(
    (s) => `  - ${s.key}（${s.name}）：${s.promptFramework}`
  ).join('\n');

  const structureDirective = lockedMeta
    ? `- 【用户已指定论证结构】：本篇议论文已指定为 \`${lockedMeta.key}\`（${lockedMeta.name}），请直接按「${lockedMeta.name}」专属分析框架深析：${lockedMeta.promptFramework}`
    : '- 【自动判定唯一最优论证结构】：对每份议论文材料，先从下方 5 大论证结构中精准判定唯一最优 `structureType`，再严格按该类型的专属分析框架展开拆解：';

  const materialsSection = extra
    ? (isMulti
      ? [
          `\n【已自动切分为 ${mats.length} 份独立文言材料（严禁合并分析，必须在 materials[] 中逐篇独立输出；每份议论文的 paragraphs[].paraIndex 与 graph.nodes[].paraIndex 必须从 1 重新起算）】`,
          ...mats.map((m, idx) => `\n--- 第 ${idx + 1} 份（${m.label}${m.title && m.title !== m.label ? ` · ${m.title}` : ''}） ---\n${m.text.slice(0, 2200)}`),
        ].join('\n')
      : `\n【文言原文】\n${extra.slice(0, 4000)}`)
    : '\n请结合所附图片直接识别并完成精读诊断（若图中含材料一/材料二或【甲】【乙】，必须按多材料分别输出到 materials[]）。';

  return [
    '你是高中语文文言文结构精读教研导师。请回归标准语文术语，严格按「5 大论证结构分析框架」与「V2.2 单一扁平 JSON 契约」拆解所附文言材料，并**只输出合法 JSON 对象**（不要 Markdown 围栏、不要表格、不要多余解释）：',
    '',
    '【一、多材料独立诊断 + 仅议论文拆论证结构（isArgumentative 必填）】',
    '- 若所附文本包含多份材料（材料一/材料二、【甲】/【乙】等），必须在 `materials[]` 中**逐份独立返回**，严禁把材料二当成材料一续段合并！单篇也放入 `materials[]` 唯一元素中。',
    '- 每份材料严格判定 `isArgumentative`（布尔值）：',
    '  * `isArgumentative: true`（议论文：策论、奏疏、史论、政论、家书说理、寓言说理等有明确论点与说理逻辑）→ 按 5 大论证结构完整输出 `structureType`、`paragraphs[]`、`graph`、`points[]`；且每份独立材料的 `paraIndex` **必须从 1 重新起算**（绝不接着前一份材料编号）。',
    '  * `isArgumentative: false`（非议论文：纯记事传记、无说理写景杂记）→ **仅筛选 `points[]` 核心词句与活用**，`structure` 必须返回 `null`（不入精读库，严禁强行硬凑论证结构）。',
    '',
    '【二、5 大论证结构与专属分析框架（统一标准语文分类）】',
    structureDirective,
    structureSpec,
    '',
    '【三、套话黑名单（严禁在任何字段出现以下空洞八股）】',
    `禁止使用：${CLASSICAL_CLICHE_BLACKLIST.join('、')}。`,
    '每个节点的 title 与 summary 必须使用 1~2 句标准语文大白话紧贴原文具体史实与道理，绝不使用生造词或空洞套话。',
    '',
    '【四、左栏原文分色高亮（paragraphs[].highlights[]）与右栏全篇结构网图（graph）铁律】',
    '- `paragraphs[]` 与原文自然段一一对应（`paraIndex` 从 1 起算），每段给出 `highlights[]`：',
    '  * `quote` 必须是该段原文中一字不差的连续子串；',
    '  * `category` 严格取 6 选 1：`thesis`（总论点，浅绿）| `conclusion`（归结警示，浅绿）| `subThesis`（分论点，浅琥珀）| `evidence`（论据·史例/事例/引证，浅沙色）| `method`（论证·对比/比喻/假设/道理，浅紫青）| `logicWord`（逻辑词·因果/转折/递进/设问/并列/假设，浅蓝）；',
    '  * `badge` 为紧跟高亮句后的极简标准语文小标（如 `总论点`、`分论点一`、`论据·史例`、`论证·对比`、`论证·比喻`、`逻辑词·因果`、`逻辑词·转折`、`归结警示`）。',
    '- `graph` 专供右栏「全篇结构网图」可视化渲染：',
    '  * `layout` 必须等于 `structureType`；',
    '  * `nodes[]`：`{ id, paraIndex, role(结构作用如“提出总论点/分论点一/反面假设/借古讽今”), title, summary(1~2句简洁段意), tone("green"|"amber"|"neutral"), row(行号从0起), col(同行列号从0起) }`；并列或正反对比段落必须放在相同 `row`、不同 `col`（如 `row:1, col:0` 与 `row:1, col:1`）以实现横向左右并排分叉展示！',
    '  * `edges[]`：`{ from, to, relation(如“总分/并列/对比/转折/递进/因果推演/由事入理/借古讽今/破立对照”), style("solid"|"dashed") }`；横向并列或对比两节点之间务必连一条 `style: "dashed"` 的横边！',
    '',
    '【五、核心词句考点（points[]）红线（仅入词句快刷与次日 4 轮，绝不混入结构精读）】',
    '- 仅筛 5~8 个考场高频易错的实词（shici）、虚词（xuci）、词类活用（huoyong）或特殊句式（syntax）；',
    '- **严禁抽取人名、地名、年号、官职等专有名词中的单字**（如太守、咸阳、建安、齐王等白区词一律跳过）；',
    '- 每条必须给出**当前语境义**（meaning）与考场易错点（misconception）。',
    '',
    '【严格 V2.2 扁平 JSON 输出格式】',
    '{',
    '  "materials": [',
    '    {',
    '      "label": "全文（多材料填 材料一 / 材料二）",',
    '      "title": "真实篇名或文末出处名（如《六国论》《将苑·将材》，禁填教辅书名）",',
    '      "source": "作者/朝代或出处（如 苏洵）",',
    '      "isArgumentative": true,',
    `      "structureType": "${lockedMeta ? lockedMeta.key : 'total_parallel | refute_establish | contrast | story_to_reason | progressive'}",`,
    '      "paragraphs": [',
    '        {',
    '          "paraIndex": 1,',
    '          "text": "第1段纯净原文",',
    '          "highlights": [',
    '            { "quote": "原文精确连续子串", "category": "thesis", "badge": "总论点" },',
    '            { "quote": "原文精确连续子串", "category": "subThesis", "badge": "分论点一" },',
    '            { "quote": "故曰", "category": "logicWord", "badge": "逻辑词·因果" }',
    '          ]',
    '        }',
    '      ],',
    '      "graph": {',
    `        "layout": "${lockedMeta ? lockedMeta.key : 'total_parallel | refute_establish | contrast | story_to_reason | progressive'}",`,
    '        "nodes": [',
    '          { "id": "n1", "paraIndex": 1, "role": "提出总论点", "title": "六国破灭，弊在赂秦", "summary": "开门否定兵不利战不善，直指赂秦为亡国根因并分立两条支线。", "tone": "green", "row": 0, "col": 0 },',
    '          { "id": "n2", "paraIndex": 2, "role": "分论点一", "title": "赂秦而力亏", "summary": "借百倍对比与抱薪救火之喻，论证割地赂秦只会加速自我削弱。", "tone": "amber", "row": 1, "col": 0 },',
    '          { "id": "n3", "paraIndex": 3, "role": "分论点二", "title": "不赂者以赂者丧", "summary": "以齐燕赵三国史例说明未赂秦者因失强援与决策失误相继覆灭。", "tone": "amber", "row": 1, "col": 1 },',
    '          { "id": "n4", "paraIndex": 4, "role": "归结警示", "title": "假设推演与借古讽今", "summary": "设想合力抗秦之势，警示北宋当政者勿为强敌积威所劫。", "tone": "green", "row": 2, "col": 0 }',
    '        ],',
    '        "edges": [',
    '          { "from": "n1", "to": "n2", "relation": "总分", "style": "solid" },',
    '          { "from": "n1", "to": "n3", "relation": "总分", "style": "solid" },',
    '          { "from": "n2", "to": "n3", "relation": "并列", "style": "dashed" },',
    '          { "from": "n2", "to": "n4", "relation": "因果推演", "style": "solid" },',
    '          { "from": "n3", "to": "n4", "relation": "因果推演", "style": "solid" }',
    '        ]',
    '      },',
    '      "points": [',
    '        {"term": "字词或句段", "category": "shici|xuci|huoyong|syntax", "sentence": "包含该词的原句", "meaning": "当前语境义", "misconception": "易错点"}',
    '      ]',
    '    },',
    '    {',
    '      "label": "（非议论文示例，单篇为议论文时省略此项）",',
    '      "title": "非议论文出处名（如《新唐书·李白传》）",',
    '      "source": "出处",',
    '      "isArgumentative": false,',
    '      "structure": null,',
    '      "points": [',
    '        {"term": "核心实词或活用", "category": "shici|xuci|huoyong|syntax", "sentence": "原句", "meaning": "当前语境义", "misconception": "易错点"}',
    '      ]',
    '    }',
    '  ]',
    '}',
    materialsSection,
  ].join('\n');
}

function stripJsonFences(raw) {
  let s = String(raw || '').trim();
  const m = s.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (m && m[1]) s = m[1].trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start !== -1 && end > start) s = s.slice(start, end + 1);
  return s;
}

function normalizeSingleClassicalMaterialObj(obj, idx = 0) {
  const rawPts = Array.isArray(obj.points)
    ? obj.points
    : Array.isArray(obj.corePoints)
      ? obj.corePoints
      : Array.isArray(obj.keyPoints)
        ? obj.keyPoints
        : [];
  const points = rawPts
    .filter((p) => p && typeof p === 'object')
    .map((p) => ({
      category: normalizeCategory(p.category || p.type),
      term: String(p.term || p.word || p.focus || '').trim(),
      sentence: String(p.sentence || p.quote || p.context || '').trim(),
      prompt: String(p.prompt || p.question || '').trim(),
      misconception: String(p.misconception || p.trap || p.surface || '').trim(),
      meaning: String(p.meaning || p.answer || p.explain || '').trim(),
      hook: String(p.hook || p.tip || '').trim(),
    }))
    .filter((p) => p.term && p.meaning);

  const structObj = obj.structure && typeof obj.structure === 'object' ? obj.structure : null;
  const srcStruct = structObj || obj;
  const structureType = normalizeClassicalStructureType(
    obj.structureType ||
      structObj?.structureType ||
      srcStruct.graph?.layout ||
      srcStruct.diagram?.layout ||
      obj.structureModel ||
      obj.archetypeKey ||
      obj.genre ||
      ''
  );
  const genre = normalizeClassicalGenre(obj.genre || obj.structureModel || (structureType ? 'argument' : ''));
  const explicitNullStruct = Object.prototype.hasOwnProperty.call(obj, 'structure') && obj.structure === null;
  const hasExplicitStructFields = Boolean(
    structObj ||
    structureType ||
    (Array.isArray(obj.paragraphs) && obj.paragraphs.length) ||
    (obj.graph && typeof obj.graph === 'object') ||
    (Array.isArray(obj.layers) && obj.layers.length) ||
    (obj.diagram && typeof obj.diagram === 'object') ||
    (obj.argumentGraph && typeof obj.argumentGraph === 'object')
  );
  const isArgumentative = typeof obj.isArgumentative === 'boolean'
    ? obj.isArgumentative
    : explicitNullStruct
      ? false
      : structureType
        ? true
        : genre === 'argument'
          ? true
          : (genre === 'biography' || genre === 'narrative')
            ? false
            : hasExplicitStructFields;

  const preserveStruct = isArgumentative || (typeof obj.isArgumentative !== 'boolean' && !explicitNullStruct && hasExplicitStructFields);
  const layers = preserveStruct ? normalizeClassicalLayersV21(srcStruct.layers, structureType) : [];
  const diagram = preserveStruct ? normalizeClassicalDiagram(srcStruct.diagram, structureType) : null;
  const paragraphs = preserveStruct ? normalizeClassicalParagraphsV22(srcStruct.paragraphs, layers) : [];
  const graph = preserveStruct ? normalizeClassicalGraphV22(srcStruct.graph, structureType, diagram) : null;
  const argumentGraph = preserveStruct && srcStruct.argumentGraph && typeof srcStruct.argumentGraph === 'object' ? srcStruct.argumentGraph : null;
  const firstGraphNode = graph?.nodes?.[0] || null;
  const thesisObj = preserveStruct
    ? normalizeClassicalThesis(srcStruct.thesis || firstGraphNode?.title || '', srcStruct.summary || firstGraphNode?.summary || '')
    : { quote: '', summary: '', text: '' };
  const summary = preserveStruct ? String(srcStruct.summary || firstGraphNode?.summary || thesisObj.summary || '').trim() : '';
  const thesis = preserveStruct ? thesisObj.text : '';
  const flowChain = preserveStruct && Array.isArray(srcStruct.flowChain)
    ? srcStruct.flowChain.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  const flowSummary = preserveStruct
    ? (String(srcStruct.flowSummary || srcStruct.thread || '').trim() ||
        (flowChain.length ? flowChain.join(' → ') : (graph?.nodes?.length ? graph.nodes.map((n) => n.role || n.title).join(' → ') : '')))
    : '';
  const boneProfile = preserveStruct && srcStruct.boneProfile && typeof srcStruct.boneProfile === 'object' ? srcStruct.boneProfile : null;
  const thread = flowSummary;

  const questionTraps = (Array.isArray(obj.questionTraps) ? obj.questionTraps : [])
    .filter((q) => q && typeof q === 'object')
    .map((q) => ({
      label: String(q.label || q.q || '题目提示').trim(),
      trap: String(q.trap || q.note || q.text || '').trim(),
      linkedTerm: String(q.linkedTerm || '').trim(),
    }))
    .filter((q) => q.trap);

  const label = String(obj.label || (idx === 0 ? '全文' : `材料${idx + 1}`)).trim();
  const title = String(obj.title || (label !== '全文' ? label : '未命名文言文精读')).trim();
  const source = String(obj.source || '').trim();
  const structure = isArgumentative
    ? {
        structureType,
        summary,
        thesis,
        thesisQuote: thesisObj.quote,
        thesisSummary: thesisObj.summary,
        thesisObj: { quote: thesisObj.quote, summary: thesisObj.summary },
        flowSummary,
        thread,
        flowChain,
        boneProfile,
        paragraphs,
        graph,
        layers,
        layerTitles: layers.map((l) => String(l?.heading || l?.title || '').trim()),
        diagram,
        argumentGraph,
      }
    : null;

  return {
    label,
    title,
    source,
    structureType,
    genre,
    isArgumentative,
    includeInLibrary: isArgumentative,
    points,
    structure,
    summary,
    thesis,
    thesisQuote: thesisObj.quote,
    thesisSummary: thesisObj.summary,
    thesisObj: { quote: thesisObj.quote, summary: thesisObj.summary },
    flowSummary,
    thread,
    flowChain,
    paragraphs,
    graph,
    layers,
    diagram,
    argumentGraph,
    boneProfile,
    questionTraps,
  };
}

export function parseClassicalJSON(raw) {
  const res = parseTolerantJson(raw, { expect: 'object', label: '文言文精读 JSON' });
  if (!res.ok) return { ok: false, error: res.error };
  const obj = res.data;

  const isMultiPayload = Array.isArray(obj.materials) && obj.materials.length > 0;
  const materials = isMultiPayload
    ? obj.materials.filter((m) => m && typeof m === 'object').map((m, idx) => normalizeSingleClassicalMaterialObj(m, idx))
    : [normalizeSingleClassicalMaterialObj(obj, 0)];

  const hasAnyContent = materials.some(
    (m) => m.points.length || m.paragraphs.length || m.graph || m.layers.length || m.diagram || m.argumentGraph || m.summary || m.flowSummary || m.flowChain.length
  );
  if (!hasAnyContent) {
    return { ok: false, error: '未提取到有效的文言文精读字段（points / paragraphs / graph / layers 均为空）' };
  }

  const primary = materials.find((m) => m.isArgumentative) || materials[0];
  const allPoints = materials.flatMap((m) => m.points);

  return {
    ok: true,
    data: {
      title: String(obj.title || primary.title || '未命名文言文精读').trim(),
      source: String(obj.source || primary.source || '').trim(),
      structureType: primary.structureType,
      genre: primary.genre,
      isArgumentative: primary.isArgumentative,
      summary: primary.summary,
      thesis: primary.thesis,
      thesisQuote: primary.thesisQuote,
      thesisSummary: primary.thesisSummary,
      thesisObj: primary.thesisObj,
      flowSummary: primary.flowSummary,
      thread: primary.thread,
      flowChain: primary.flowChain,
      paragraphs: primary.paragraphs,
      graph: primary.graph,
      layers: primary.layers,
      diagram: primary.diagram,
      argumentGraph: primary.argumentGraph,
      boneProfile: primary.boneProfile,
      whiteZoneNote: String(obj.whiteZoneNote || '已过滤人名、地名、年号、官职等专有名词').trim(),
      points: allPoints,
      questionTraps: materials.flatMap((m) => m.questionTraps),
      materials,
      isMultiMaterial: materials.length > 1,
    },
  };
}

export function pointScheduleOf(pt) {
  const start = startOfDay(pt.startAt || pt.nextDue || Date.now());
  return CLASSICAL_OFFSETS.map((o) => start + o * DAY);
}

export function isPointFinished(pt) {
  if (!pt) return false;
  if (pt.reviewStatus === 'graduated' || pt.mastered === true) return true;
  return Boolean(pt.day0Done) && (pt.round || 0) >= (pt.totalRounds || CLASSICAL_TOTAL_ROUNDS);
}

export function isPointDue(pt, now = Date.now()) {
  if (!pt || isPointFinished(pt)) return false;
  if (!pt.day0Done) return true;
  if (pt.inReview === false || pt.reviewStatus === 'not_enrolled') return false;
  if (!pt.nextDue) return false;
  return pt.nextDue <= startOfDay(now) + DAY - 1;
}

export function pointStageInfo(pt) {
  if (!pt) return { label: '', code: 'day0' };
  if (isPointFinished(pt)) return { label: '已彻底掌握', code: 'done' };
  if (!pt.day0Done) return { label: '当天快刷', code: 'day0' };
  const r = Math.min(pt.round || 0, CLASSICAL_TOTAL_ROUNDS - 1);
  const day = CLASSICAL_OFFSETS[r];
  if (r === 1 && !pt.r2Failed) {
    return { label: `第 ${day} 天 · 秒懂直跳第 15 天`, short: `第${day}天`, code: 'day3_jump' };
  }
  if (r === 1 && pt.r2Failed) {
    return { label: `第 ${day} 天（曾错 · 走 7→15 天）`, short: `第${day}天`, code: 'day3_seq' };
  }
  return { label: `第 ${day} 天复刷`, short: `第${day}天`, code: `day${day}` };
}

/**
 * 闪卡正面纯盲考提问（不泄露词类活用、特殊句式或易错提示，只考意思或词句翻译）
 */
export function makeDefaultPrompt(pt) {
  const term = String(pt?.term || '').trim();
  if (pt?.category === 'syntax' || term.length >= 3) {
    return `请口头翻译「${term}」（或结合原句说出准确意思）`;
  }
  return `请说出「${term}」在此句中的意思（或翻译）`;
}

export async function syncPassageDay0Flag(passageId, now = Date.now()) {
  const passage = await db.get('passages', passageId);
  if (!passage) return;
  const pts = (await db.getAll('classicalPoints')).filter((p) => p.passageId === passageId);
  const allDay0Done = pts.length > 0 && pts.every((p) => p.day0Done);
  if (Boolean(passage.todayDrilled) !== allDay0Done) {
    await db.put('passages', {
      ...passage,
      todayDrilled: allDay0Done,
      todayDrilledAt: allDay0Done ? now : null,
    });
  }
}

/**
 * 闪卡「秒懂 ✓」：
 * - 当天快刷（day0Done=false）→ 打卡当天完成，排到第 1 天
 * - 第 1 天（round=0）→ 进第 3 天（round=1）
 * - 第 3 天（round=1）：未曾错则直接跳过第 7 天直达第 15 天（round=3）；曾错则进第 7 天（round=2）
 * - 第 7 天（round=2）→ 进第 15 天（round=3）
 * - 第 15 天（round=3）→ 彻底掌握（round=4）
 */
export async function passPoint(pointId, now = Date.now()) {
  const pt = await db.get('classicalPoints', pointId);
  if (!pt) return null;
  const total = pt.totalRounds || CLASSICAL_TOTAL_ROUNDS;

  if (!pt.day0Done) {
    const sched = pointScheduleOf(pt);
    const next = applyReviewStatus(
      {
        ...pt,
        day0Done: true,
        round: 0,
        totalRounds: total,
        nextDue: Math.max(sched[0], startOfDay(now) + DAY),
        [SNAPSHOT_KEY]: buildSnapshot(pt, 'day0-pass', now),
        history: [...(pt.history || []), { stage: 'day0', at: now, result: 'pass' }],
      },
      now
    );
    await db.put('classicalPoints', next);
    await syncPassageDay0Flag(pt.passageId, now);
    bus.emit('review:changed', { store: 'classicalPoints', id: pointId, kind: 'day0-pass', at: now });
    return { ...next, completedDay0: true, jumpedToFinal: false };
  }

  const prevRound = pt.round || 0;
  const jumpedToFinal = prevRound === 1 && !pt.r2Failed && total >= 4;
  const round = jumpedToFinal ? total - 1 : Math.min(prevRound + 1, total);
  const next = applyReviewStatus(
    {
      ...pt,
      totalRounds: total,
      round,
      skippedRounds: jumpedToFinal ? [2] : (pt.skippedRounds || []),
      [SNAPSHOT_KEY]: buildSnapshot(pt, 'round-pass', now),
      history: [
        ...(pt.history || []),
        jumpedToFinal
          ? { round, jumpedFrom: 2, at: now, result: 'pass_jump15' }
          : { round, at: now, result: 'pass' },
      ],
    },
    now
  );

  if (round >= total) {
    next.nextDue = null;
  } else {
    const sched = pointScheduleOf(next);
    next.nextDue = Math.max(sched[round], startOfDay(now) + DAY);
  }
  // nextDue 定稿后再刷新一次复习状态
  const finalRec = applyReviewStatus(next, now);
  await db.put('classicalPoints', finalRec);
  bus.emit('review:changed', { store: 'classicalPoints', id: pointId, kind: 'round-pass', at: now });
  return { ...finalRec, completedDay0: false, jumpedToFinal };
}

/**
 * 闪卡「卡壳 · 本轮再刷」：
 * - 若处于第 3 天（day0Done=true 且 round=1），标记 r2Failed=true，后续即使本轮刷过也必须走第 7 天和第 15 天！
 * - 当次速刷队列会将其插回队尾，直到本次刷通为止。
 */
export async function failPoint(pointId, now = Date.now()) {
  const pt = await db.get('classicalPoints', pointId);
  if (!pt) return null;
  const prevRound = pt.round || 0;
  const isDay3 = Boolean(pt.day0Done) && prevRound === 1;
  const next = applyReviewStatus(
    {
      ...pt,
      r2Failed: isDay3 ? true : Boolean(pt.r2Failed),
      [SNAPSHOT_KEY]: buildSnapshot(pt, 'point-fail', now),
      history: [...(pt.history || []), { stage: pt.day0Done ? `r${prevRound + 1}` : 'day0', at: now, result: 'fail' }],
    },
    now
  );
  await db.put('classicalPoints', next);
  bus.emit('review:changed', { store: 'classicalPoints', id: pointId, kind: 'point-fail', at: now });
  return { ...next, markedDay3Fail: isDay3 };
}

export async function saveClassicalPassage(parsed, { imageBlobs = [], rawText = '', isDemo = false, demoId = null, demoVersion = 1, pointOverrides = null } = {}) {
  const now = Date.now();
  const id = demoId || `cl-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const imageIds = [];
  for (let i = 0; i < imageBlobs.length; i++) {
    const rawBlob = imageBlobs[i];
    if (!rawBlob) continue;
    const compressed = await compressImage(rawBlob).catch(() => ({ blob: rawBlob }));
    const imgId = `img-${id}-${i}`;
    await db.put('images', {
      id: imgId,
      problemId: id,
      blob: compressed.blob || rawBlob,
      createdAt: now,
    });
    imageIds.push(imgId);
  }

  const pointIds = [];
  const rawPointsList = Array.isArray(parsed?.points) ? parsed.points : [];
  for (let i = 0; i < rawPointsList.length; i++) {
    const p = rawPointsList[i];
    const ptId = `${id}-pt-${i + 1}`;
    const ov = typeof pointOverrides === 'function' ? pointOverrides(i, now) : {};
    const record = enrollToFourRoundReview(
      {
        id: ptId,
        passageId: id,
        passageTitle: parsed.title,
        category: normalizeCategory(p.category),
        term: p.term,
        sentence: p.sentence,
        prompt: makeDefaultPrompt(p),
        misconception: p.misconception,
        meaning: p.meaning,
        hook: p.hook,
        day0Done: false,
        round: 0,
        totalRounds: CLASSICAL_TOTAL_ROUNDS,
        createdAt: now,
        startAt: now,
        nextDue: startOfDay(now) + DAY,
        r2Failed: false,
        skippedRounds: [],
        history: [],
        ...ov,
      },
      now
    );
    await db.put('classicalPoints', record);
    pointIds.push(ptId);
  }

  const ptsSaved = await Promise.all(pointIds.map((pid) => db.get('classicalPoints', pid)));
  const todayDrilled = ptsSaved.length > 0 && ptsSaved.every((x) => x?.day0Done);

  const normStructureType = normalizeClassicalStructureType(
    parsed.structureType || parsed.graph?.layout || parsed.diagram?.layout || parsed.structureModel || parsed.genre || ''
  );
  const normGenre = normalizeClassicalGenre(parsed.genre || parsed.structureModel || (normStructureType ? 'argument' : ''));
  const flowChain = Array.isArray(parsed.flowChain) ? parsed.flowChain.map((s) => String(s || '').trim()).filter(Boolean) : [];
  const layers = normalizeClassicalLayersV21(parsed.layers, normStructureType);
  const diagram = normalizeClassicalDiagram(parsed.diagram, normStructureType);
  const paragraphs = normalizeClassicalParagraphsV22(parsed.paragraphs, layers);
  const graph = normalizeClassicalGraphV22(parsed.graph, normStructureType, diagram);
  const layerTitles = Array.isArray(parsed.layerTitles) && parsed.layerTitles.length
    ? parsed.layerTitles
    : layers.map((ly) => String(ly?.heading || ly?.title || '').trim());
  const thesisNorm = normalizeClassicalThesis(
    parsed.thesisObj || (parsed.thesisQuote ? { quote: parsed.thesisQuote, summary: parsed.thesisSummary || parsed.summary } : parsed.thesis),
    parsed.summary
  );
  const flowSummary = String(parsed.flowSummary || parsed.thread || '').trim() ||
    (flowChain.length ? flowChain.join(' → ') : (graph?.nodes?.length ? graph.nodes.map((n) => n.role || n.title).join(' → ') : ''));

  const physicalParagraphs = Array.isArray(parsed.physicalParagraphs)
    ? parsed.physicalParagraphs.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  const finalRawText = String(rawText || '').trim() || physicalParagraphs.join('\n\n');

  const passage = {
    id,
    title: parsed.title,
    source: parsed.source || '',
    structureType: normStructureType,
    genre: normGenre,
    structureModel: normStructureType || normGenre,
    thesis: thesisNorm.text,
    thesisQuote: thesisNorm.quote,
    thesisSummary: thesisNorm.summary,
    thesisObj: { quote: thesisNorm.quote, summary: thesisNorm.summary },
    flowSummary,
    thread: flowSummary,
    summary: String(parsed.summary || thesisNorm.summary || '').trim(),
    flowChain,
    physicalParagraphs,
    paragraphs,
    graph,
    layers,
    layerTitles,
    diagram,
    argumentGraph: parsed.argumentGraph && typeof parsed.argumentGraph === 'object' ? parsed.argumentGraph : null,
    boneProfile: parsed.boneProfile && typeof parsed.boneProfile === 'object' ? parsed.boneProfile : null,
    skeleton: parsed.skeleton && typeof parsed.skeleton === 'object' ? parsed.skeleton : null,
    analysisV3: parsed.analysisV3 && typeof parsed.analysisV3 === 'object' ? parsed.analysisV3 : null,
    whiteZoneNote: parsed.whiteZoneNote || '',
    questionTraps: parsed.questionTraps || [],
    rawText: finalRawText,
    imageIds,
    pointIds,
    todayDrilled,
    todayDrilledAt: todayDrilled ? now : null,
    isDemo: Boolean(isDemo),
    demoVersion,
    createdAt: now,
  };
  await db.put('passages', passage);
  return passage;
}

/**
 * 仅保存非议论文材料的核心词句/活用考点卡（绝不写入 passages 文言文精读库）：
 * - 考点卡附带材料出处标签（passageTitle / source / materialLabel）；
 * - 严格遵守 Day 0 当天快刷、第 1 轮次日（startOfDay + DAY）到期的调度边界。
 */
export async function saveClassicalPointsOnly(pointsList = [], { sourceTitle = '', source = '', materialLabel = '', now = Date.now() } = {}) {
  const validPts = (Array.isArray(pointsList) ? pointsList : []).filter((p) => p && String(p.term || '').trim() && String(p.meaning || '').trim());
  const saved = [];
  const batchPrefix = `clpt-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  for (let i = 0; i < validPts.length; i++) {
    const p = validPts[i];
    const ptId = `${batchPrefix}-${i + 1}`;
    const record = enrollToFourRoundReview(
      {
        id: ptId,
        passageId: '',
        passageTitle: String(sourceTitle || source || materialLabel || '文言文核心考点').trim(),
        source: String(source || sourceTitle || '').trim(),
        materialLabel: String(materialLabel || '').trim(),
        category: normalizeCategory(p.category),
        term: String(p.term || '').trim(),
        sentence: String(p.sentence || '').trim(),
        prompt: makeDefaultPrompt(p),
        misconception: String(p.misconception || '').trim(),
        meaning: String(p.meaning || '').trim(),
        hook: String(p.hook || '').trim(),
        day0Done: false,
        round: 0,
        totalRounds: CLASSICAL_TOTAL_ROUNDS,
        createdAt: now,
        startAt: now,
        nextDue: startOfDay(now) + DAY,
        r2Failed: false,
        skippedRounds: [],
        history: [],
      },
      now
    );
    await db.put('classicalPoints', record);
    saved.push(record);
  }
  return saved;
}

/**
 * 文言文多材料严格分流入库：
 * - 非议论文（includeInLibrary === false）：不进 passages 精读库，仅把核心词句考点卡写入 classicalPoints（当天快刷 + 次日 4 轮）；
 * - 议论文（includeInLibrary === true）：每份议论材料独立存入 passages 精读库（若材料一、材料二均为议论文，拆为两条独立记录绝不合并），同时写入其考点卡。
 */
export async function saveClassicalMaterialsBatch(materials = [], { imageBlobs = [], defaultTitle = '', defaultSource = '', now = Date.now() } = {}) {
  const list = Array.isArray(materials) ? materials.filter((m) => m && typeof m === 'object') : [];
  const savedPassages = [];
  const savedPointsOnly = [];
  let totalPointsCount = 0;
  const isMulti = list.length > 1;

  for (let i = 0; i < list.length; i++) {
    const mat = list[i];
    const shouldEnterLib = typeof mat.includeInLibrary === 'boolean'
      ? mat.includeInLibrary
      : Boolean(mat.isArgumentative);
    const label = String(mat.label || (isMulti ? `材料${i + 1}` : '全文')).trim();
    const rawMatTitle = String(mat.title || '').trim();
    const baseTitle = String(defaultTitle || '').trim();

    let resolvedTitle = rawMatTitle || baseTitle || '文言文精读篇目';
    if (isMulti) {
      // 多材料场景下，若每份材料标题相同或与通用父标题一致，自动追加「·材料一 / ·材料二」确保两条精读记录清晰区分
      const sameAsParent = !rawMatTitle || (baseTitle && rawMatTitle === baseTitle);
      const duplicateWithSibling = list.some((other, j) => j !== i && String(other?.title || '').trim() === resolvedTitle);
      if ((sameAsParent || duplicateWithSibling) && label && label !== '全文' && !resolvedTitle.includes(label)) {
        resolvedTitle = `${resolvedTitle}·${label}`;
      }
    }

    const pts = Array.isArray(mat.points) ? mat.points : [];
    const matSource = String(mat.source || defaultSource || '').trim();

    if (shouldEnterLib) {
      const struct = mat.structure && typeof mat.structure === 'object' ? mat.structure : mat;
      const resolvedStructType = normalizeClassicalStructureType(
        mat.structureType || struct.structureType || struct.graph?.layout || mat.graph?.layout || struct.diagram?.layout || mat.diagram?.layout || mat.structureModel || ''
      );
      const passage = await saveClassicalPassage(
        {
          title: resolvedTitle,
          source: matSource,
          structureType: resolvedStructType,
          genre: mat.genre || (mat.isArgumentative ? 'argument' : ''),
          structureModel: resolvedStructType || mat.structureModel || mat.genre || (mat.isArgumentative ? 'argument' : ''),
          thesis: struct.thesisObj || struct.thesis || mat.thesisObj || mat.thesis || '',
          thesisQuote: struct.thesisQuote || mat.thesisQuote || '',
          thesisSummary: struct.thesisSummary || mat.thesisSummary || '',
          flowSummary: struct.flowSummary || mat.flowSummary || struct.thread || mat.thread || '',
          thread: struct.flowSummary || struct.thread || mat.flowSummary || mat.thread || '',
          summary: struct.summary || mat.summary || '',
          flowChain: Array.isArray(struct.flowChain) ? struct.flowChain : (Array.isArray(mat.flowChain) ? mat.flowChain : []),
          physicalParagraphs: Array.isArray(mat.physicalParagraphs)
            ? mat.physicalParagraphs
            : (Array.isArray(struct.physicalParagraphs) ? struct.physicalParagraphs : []),
          paragraphs: Array.isArray(struct.paragraphs) ? struct.paragraphs : (Array.isArray(mat.paragraphs) ? mat.paragraphs : []),
          graph: struct.graph || mat.graph || null,
          layers: Array.isArray(struct.layers) ? struct.layers : (Array.isArray(mat.layers) ? mat.layers : []),
          layerTitles: Array.isArray(struct.layerTitles) ? struct.layerTitles : undefined,
          diagram: struct.diagram || mat.diagram || null,
          argumentGraph: struct.argumentGraph || mat.argumentGraph || null,
          boneProfile: struct.boneProfile || mat.boneProfile || null,
          skeleton: struct.skeleton || mat.skeleton || null,
          analysisV3: mat.analysisV3 || struct.analysisV3 || null,
          whiteZoneNote: '已过滤人名、地名、年号、官职等专有名词',
          points: pts,
          questionTraps: mat.questionTraps || [],
        },
        {
          rawText: String(mat.text || mat.rawText || '').trim(),
          imageBlobs: i === 0 ? imageBlobs : [],
        }
      );
      savedPassages.push(passage);
      totalPointsCount += (passage.pointIds || []).length;
    } else {
      const savedPts = await saveClassicalPointsOnly(pts, {
        sourceTitle: resolvedTitle,
        source: matSource || resolvedTitle,
        materialLabel: label,
        now: now + i,
      });
      savedPointsOnly.push(...savedPts);
      totalPointsCount += savedPts.length;
    }
  }

  return {
    savedPassages,
    savedPointsOnly,
    totalPointsCount,
    primaryPassage: savedPassages[0] || null,
  };
}

export async function addPointToPassage(passageId, pointInput) {
  const passage = await db.get('passages', passageId);
  if (!passage) return null;
  const now = Date.now();
  const ptId = `${passageId}-pt-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const cat = normalizeCategory(pointInput.category);
  const term = String(pointInput.term || '').trim();
  const sentence = String(pointInput.sentence || term).trim();
  const meaning = String(pointInput.meaning || '').trim();
  if (!term || !meaning) return null;

  const record = enrollToFourRoundReview(
    {
      id: ptId,
      passageId,
      passageTitle: passage.title,
      category: cat,
      term,
      sentence,
      prompt: makeDefaultPrompt({ category: cat, term }),
      misconception: String(pointInput.misconception || '').trim(),
      meaning,
      hook: String(pointInput.hook || '').trim(),
      day0Done: false,
      round: 0,
      totalRounds: CLASSICAL_TOTAL_ROUNDS,
      createdAt: now,
      startAt: now,
      nextDue: startOfDay(now) + DAY,
      r2Failed: false,
      skippedRounds: [],
      history: [],
    },
    now
  );
  await db.put('classicalPoints', record);
  await db.put('passages', {
    ...passage,
    pointIds: [...(passage.pointIds || []), ptId],
    todayDrilled: false,
  });
  return record;
}

/**
 * 【显式删除单条文言考点】写入墓碑防回弹 + 本地移除 + 同步所属篇目 pointIds。
 */
export async function deleteClassicalPoint(pointId, { confirmed = false } = {}) {
  if (!confirmed) {
    throw new Error('删除文言考点必须经过用户确认（confirmed: true）');
  }
  const pt = await db.get('classicalPoints', pointId).catch(() => null);
  await db.delete('classicalPoints', pointId);
  if (pt?.passageId) {
    const passage = await db.get('passages', pt.passageId).catch(() => null);
    if (passage) {
      const nextIds = (passage.pointIds || []).filter((id) => id !== pointId);
      await db.put('passages', { ...passage, pointIds: nextIds, updatedAt: Date.now() });
      await syncPassageDay0Flag(pt.passageId);
    }
  }
  bus.emit('db:classical-changed');
  bus.emit('review:changed', { store: 'classicalPoints', id: pointId, kind: 'delete-point', at: Date.now() });
  bus.emit('ledger:changed');
  return true;
}

/**
 * 【显式删除】仅在用户点击删除并通过二次确认后调用。
 * 写入墓碑（篇目 + 可选联动考点）后再本地移除，保证另一端同步时不会把它们合并回来。
 */
export async function deleteClassicalPassage(passageId, { confirmed = false, deleteLinkedPoints = true } = {}) {
  if (!confirmed) {
    throw new Error('删除文言文篇目必须经过用户二次确认（confirmed: true）');
  }
  const now = Date.now();
  const passage = await db.get('passages', passageId);
  const pts = (await db.getAll('classicalPoints')).filter((p) => p.passageId === passageId);
  await db.addTombstone('passages', passageId, now);
  let deletedPointsCount = 0;
  if (deleteLinkedPoints) {
    for (const pt of pts) {
      await db.addTombstone('classicalPoints', pt.id, now);
      await db.hardDelete('classicalPoints', pt.id);
      deletedPointsCount += 1;
    }
  } else {
    // 若用户选择保留考点卡，解除与已删篇目的 passageId 级联绑定，防止同步时被 CASCADE_PARENT 误删
    for (const pt of pts) {
      await db.put('classicalPoints', {
        ...pt,
        passageId: '',
        passageTitle: pt.passageTitle || passage?.title || '文言文核心考点',
        updatedAt: now,
      });
    }
  }
  const imgs = (await db.getAll('images')).filter((im) => im.problemId === passageId);
  for (const im of imgs) await db.hardDelete('images', im.id);
  if (passage) await db.hardDelete('passages', passageId);
  bus.emit('db:classical-changed');
  bus.emit('review:changed', { store: 'passages', id: passageId, kind: 'delete-passage', at: now });
  bus.emit('ledger:changed');
  return { deletedPassage: Boolean(passage), deletedPointsCount };
}

export async function countClassicalDue(now = Date.now()) {
  const pts = await db.getAll('classicalPoints').catch(() => []);
  let day0Due = 0;
  let spacedDue = 0;
  let mastered = 0;
  for (const pt of pts) {
    if (isPointFinished(pt)) {
      mastered++;
    } else if (!pt.day0Done) {
      day0Due++;
    } else if (isPointDue(pt, now)) {
      spacedDue++;
    }
  }
  return { totalDue: day0Due + spacedDue, day0Due, spacedDue, mastered, total: pts.length };
}

export function fmtPointDue(pt) {
  if (isPointFinished(pt)) return '全部掌握';
  if (!pt.day0Done) return '今天快刷';
  return pt.nextDue ? fmtDate(pt.nextDue) : '—';
}

/**
 * 灌入 2 篇文言文红灯区示范篇目：
 * 1) 邹忌讽齐王纳谏（新录状态 · 当天待快刷）
 * 2) 廉颇蔺相如列传（第 3 天到期状态 · 立即可体验「第3天秒懂直跳第15天 / 卡壳走7→15天」与跨篇混刷）
 */
export async function seedClassicalDemo() {
  const existing1 = await db.get('passages', 'demo-cl-zouji');
  if (!existing1) {
    await saveClassicalPassage(
      {
        title: '《战国策·邹忌讽齐王纳谏》节选',
        source: '公开示范 · 高考文言高频篇',
        summary: '主人公以照镜比美受蒙蔽类比君主受左右私心蒙蔽，进谏广开言路后终使邻国朝服。',
        whiteZoneNote: '已过滤人名（邹忌、徐公）、地名（城北、燕赵韩魏）及“修八尺有余”等白区修饰细节。',
        points: [
          {
            category: 'shici',
            term: '私',
            sentence: '吾妻之美我者，私我也。',
            prompt: '「私」在这里不是“自私”，语境真义是什么？',
            misconception: '易按现代义误解为“自私、私人”。',
            meaning: '动词，偏爱（因情感亲近而偏袒）。',
            hook: '妻私我、妾畏我、客有求——三层递进，私 = 偏爱。',
          },
          {
            category: 'syntax',
            term: '忌不自信',
            sentence: '忌不自信，而复问其妾曰。',
            prompt: '「忌不自信」存在什么语序反转？请还原正常语序。',
            misconception: '顺读容易误看成现代词“不自信（自卑）”。',
            meaning: '否定句代词宾语前置：应还原为「忌不信自（不相信自己）」。',
            hook: '否定词（不/莫/未）+ 代词（自/之/己）+ 动词 → 立刻把宾语拉回动词后！',
          },
          {
            category: 'huoyong',
            term: '美',
            sentence: '吾妻之美我者，私我也。',
            prompt: '「美」在这里发生了什么“身份造假”？如何翻译？',
            misconception: '表面是形容词“美丽”，若直译会缺谓语动词。',
            meaning: '形容词意动用法：以……为美（认为我美）。',
            hook: '形容词后直接跟代词「我」作宾语 → 必是意动或使动，此处主观看法即“认为……美”。',
          },
          {
            category: 'huoyong',
            term: '面刺',
            sentence: '群臣吏民，能面刺寡人之过者，受上赏。',
            prompt: '「面」在此处是什么活用？不要漏译。',
            misconception: '容易只把「面」当普通名词“脸面”。',
            meaning: '名词作状语：当面（当面指责寡人的过错）。',
            hook: '名词直接贴在动词「刺」前表方式 → 名作状，译为“当面”。',
          },
        ],
        questionTraps: [
          {
            label: '翻译高频雷区',
            trap: '把「不自信」直接照抄为“不自信”，漏掉了否定句宾语前置的「不相信自己」。',
            linkedTerm: '忌不自信',
          },
          {
            label: '实词选择题陷阱',
            trap: '干扰项常把「面刺」的「刺」曲解为“刺杀”，把「私我」的「私」曲解为“私下联系”。',
            linkedTerm: '私',
          },
        ],
      },
      { isDemo: true, demoId: 'demo-cl-zouji', demoVersion: 1 }
    );
  }

  const existing2 = await db.get('passages', 'demo-cl-lianpo');
  if (!existing2) {
    await saveClassicalPassage(
      {
        title: '《史记·廉颇蔺相如列传》节选',
        source: '公开示范 · 第3天复刷示例',
        summary: '使者持璧入秦见对方无意偿城，借指瑕取回宝玉并怒斥失信，以柔克刚保全国家体面。',
        whiteZoneNote: '已过滤人名（秦王、缪贤）、地名（赵、咸阳、章台）及礼仪铺陈等白区内容。',
        points: [
          {
            category: 'shici',
            term: '谢',
            sentence: '秦王恐其破璧，乃辞谢固请。',
            prompt: '「辞谢」中的「谢」不是感谢，语境真义是什么？',
            misconception: '极易按现代义误译为“感谢”。',
            meaning: '道歉、赔礼（婉言道歉并坚决请求）。',
            hook: '文言里「谢」九成不是感谢：对上位/理亏时 = 道歉；拒绝 = 谢绝；告别 = 辞别。',
          },
          {
            category: 'syntax',
            term: '见欺于王',
            sentence: '臣诚恐见欺于王而负赵。',
            prompt: '「见欺于王」的主谓方向是什么？谁欺骗了谁？',
            misconception: '容易把「见」误看成“看见”，导致主被动颠倒。',
            meaning: '双重被动句（「见……于……」）：我实在害怕被大王欺骗而辜负赵国。',
            hook: '「见 + 动词 + 于 + 施动者」= 铁打的被动标志，动作反向打回主语！',
          },
          {
            category: 'huoyong',
            term: '衣褐',
            sentence: '乃使其从者衣褐，怀其璧，从径道亡。',
            prompt: '「衣褐」和「怀其璧」里的「衣」「怀」发生了什么活用？',
            misconception: '表面都是名词（衣服、怀抱），直接按名词翻译句子不通。',
            meaning: '名词作动词：「衣」译为“穿着（粗布衣）”，「怀」译为“怀揣着（宝玉）”。',
            hook: '两个名词并列连用（衣+褐 / 怀+璧），前一个名词必然变身动词！',
          },
        ],
        questionTraps: [
          {
            label: '断句与句意雷区',
            trap: '若忽略「见欺于王」的被动反转，容易把主语错判成“秦王害怕受骗”。',
            linkedTerm: '见欺于王',
          },
        ],
      },
      {
        isDemo: true,
        demoId: 'demo-cl-lianpo',
        demoVersion: 1,
        pointOverrides: (_idx, now) => ({
          day0Done: true,
          round: 1, // 处于第 3 天到期状态，可立刻体验「秒懂直跳第15天」或「卡壳走7→15天」
          startAt: startOfDay(now) - 3 * DAY,
          nextDue: startOfDay(now),
          history: [
            { stage: 'day0', at: now - 3 * DAY, result: 'pass' },
            { round: 1, at: now - 2 * DAY, result: 'pass' },
          ],
        }),
      }
    );
  }
}
