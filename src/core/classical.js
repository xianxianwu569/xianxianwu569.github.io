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
import { CLASSICAL_GENRES, normalizeClassicalGenre } from './taxonomy-dictionary.js';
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

/** 提取材料尾部出处作为标题（如「(节选自《颜氏家训·勉学》)」→「《颜氏家训·勉学》」） */
function extractMaterialTitleFromText(text, fallback = '') {
  const s = String(text || '').trim();
  const srcMatch = s.match(/[（(]\s*(?:节?选自|摘自|出自)\s*([^）)\n]{2,40})[）)]/);
  if (srcMatch && srcMatch[1]) {
    return srcMatch[1].trim();
  }
  const bookMatch = s.match(/《([^》\n]{2,28})》/);
  if (bookMatch && bookMatch[0]) {
    return bookMatch[0].trim();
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
 * V2.0 统一文言文 AI / 免 API 精读提示词（全仓唯一入口，收编原 classical.js 与 chinese-study.js 两套提示词）
 * - 自动用 splitClassicalMaterials 切分多材料，逐篇独立诊断，严禁把材料二当成材料一续段合并；
 * - 严格按 isArgumentative 分流：仅议论文拆论证结构（structure），非议论文只抽核心词句活用（structure: null）。
 */
export function buildClassicalPrompt(rawText = '') {
  const extra = String(rawText || '').trim();
  const mats = splitClassicalMaterials(extra);
  const isMulti = mats.length > 1;
  const genreSpec = CLASSICAL_GENRES.map((g) => `  - ${g.key}（${g.name}）：${g.desc}`).join('\n');
  const relationsStr = CLASSICAL_GRAPH_RELATIONS.join(' / ');

  const materialsSection = extra
    ? (isMulti
      ? [
          `\n【已自动切分为 ${mats.length} 份独立文言材料（严禁合并分析，必须在 materials[] 中逐篇独立输出）】`,
          ...mats.map((m, idx) => `\n--- 第 ${idx + 1} 份（${m.label}${m.title && m.title !== m.label ? ` · ${m.title}` : ''}） ---\n${m.text.slice(0, 2200)}`),
        ].join('\n')
      : `\n【文言原文与题目】\n${extra.slice(0, 4000)}`)
    : '\n请结合所附图片直接识别并完成精读诊断（若图中含材料一/材料二或【甲】【乙】，必须按多材料分别输出到 materials[]）。';

  return [
    '你是高中语文文言文反套路精读教研导师。请严格按以下方法论逐篇拆解所附文言材料，并**只输出合法 JSON 对象**（不要 Markdown 围栏、不要表格、不要多余解释）：',
    '',
    '【一、多材料独立诊断 + 先判体裁与是否议论文（isArgumentative 必填）】',
    '- 若所附文本包含多份材料（如材料一/材料二、【甲】/【乙】等），必须在 `materials[]` 中**逐份独立返回**，严禁把材料二当成材料一的续段合并分析！单篇也放入 `materials[]` 的唯一元素中。',
    '- 每份材料必选且仅选 1 个真实体裁（genre）：',
    genreSpec,
    '- 每份材料必须严格判定 `isArgumentative`（布尔值）：',
    '  * `isArgumentative: true`（议论文结构）：策论、奏疏、史论、政论、家书说理等有明确中心论点与论证推进逻辑的文言文 → 完整拆解 `structure`（含 summary/thesis/flowChain/layers/argumentGraph）并筛选 `points[]`。',
    '  * `isArgumentative: false`（非议论文）：人物传记、史传纪事、游记杂记等以叙事写人为主的文言文 → **仅筛选 `points[]` 核心词句与活用**，`structure` 必须返回 `null`（不入精读库，严禁强行硬凑论证结构）。',
    '',
    '【二、套话黑名单（严禁在任何字段中出现以下空洞八股）】',
    `禁止使用：${CLASSICAL_CLICHE_BLACKLIST.join('、')}。`,
    '每一层的 title、core、sentenceLogic 必须紧贴原文具体人事或事理，凡出现黑名单套话视为不合格。',
    '',
    '【三、仅当 isArgumentative === true 时拆解 structure（layers[] + argumentGraph）】',
    '- layers[] 每层铁律：',
    '  * title：紧贴本层原文具体内容起小标题（严禁套话）；',
    '  * core：本层干了什么 / 论证了什么（严格 ≤25 字）；',
    '  * sentenceLogic：拆解句间咬合与暗转，**必须直接引用原文 3~8 字锚定**（如指出“犹”“然”“而”“乃”如何硬拐、主语在何处切换、因果或反衬如何扣合）；',
    '  * hooks：与前后层的真实因果/反衬/伏笔钩子（没有真实钩子时必须填 null，严禁硬凑）；',
    '  * pitfalls：本层高频读错点（主语省略、古今异义、特殊句式或专名排雷；无明显雷区时填 null）；',
    '  * sentences[]：标注本层关键句的语义角色（role 取 thesis | evidence | hinge | normal，标出 quote 与简短 label，核心骨架句设 isCoreSkeleton: true）。',
    '- argumentGraph（真实语义有向图）：',
    '  * nodes：提炼本篇 3~7 个真实语义节点 `{ id, label, type("thesis|evidence|turning|event|character|conclusion"), layerIndex }`；',
    `  * edges：只画真实语义关系 \`{ from, to, relation }\`，relation 必须严格取自：${relationsStr}。严禁机械按第 1→2→3 段顺序硬连。`,
    '',
    '【四、核心考点（points[]）红线（议论文与非议论文均需输出）】',
    '- 仅筛 5~8 个考场高频易错的实词（shici）、虚词（xuci）、词类活用（huoyong）或特殊句式（syntax）；',
    '- **严禁抽取人名、地名、年号、官职等专有名词中的单字**（如太守、咸阳、建安、齐王等白区词一律跳过）；',
    '- 每条必须给出**当前语境义**（meaning），并写一句考场易错点（misconception），prompt 只问意思或译法严禁剧透活用/句式名称。',
    '',
    '【严格 JSON 输出格式（统一 materials[] 数组）】',
    '{',
    '  "materials": [',
    '    {',
    '      "label": "材料一（单篇填 全文）",',
    '      "title": "本材料篇名或出处（如《新唐书·李白传》）",',
    '      "source": "朝代/作者或出处",',
    '      "genre": "biography | argument | narrative",',
    '      "isArgumentative": false,',
    '      "points": [',
    '        {"term": "字词或句段", "category": "shici|xuci|huoyong|syntax", "sentence": "包含该词的原句", "meaning": "当前语境义", "misconception": "易错点"}',
    '      ],',
    '      "structure": null',
    '    },',
    '    {',
    '      "label": "材料二",',
    '      "title": "本材料篇名（如《将苑·将材》）",',
    '      "source": "出处",',
    '      "genre": "argument",',
    '      "isArgumentative": true,',
    '      "points": [',
    '        {"term": "字词或句段", "category": "shici|xuci|huoyong|syntax", "sentence": "包含该词的原句", "meaning": "当前语境义", "misconception": "易错点"}',
    '      ],',
    '      "structure": {',
    '        "summary": "一句话中心主旨/论证核心（禁套话）",',
    '        "thesis": "全篇核心论点句（可引用原文）",',
    '        "flowChain": ["具体节点1", "具体节点2", "具体节点3"],',
    '        "boneProfile": {"opening": "起笔切入", "thesis": "核心论点", "middlePattern": "中段推进", "ending": "结尾落点"},',
    '        "layers": [',
    '          {',
    '            "title": "紧贴原文的本层小标题（禁套话）",',
    '            "core": "本层论证什么（≤25字）",',
    '            "sentenceLogic": "引用原文3~8字锚定，说明句间咬合或虚词硬拐",',
    '            "hooks": "前后真实因果/反衬钩子，无则 null",',
    '            "pitfalls": "主语省略/古今异义/专名排雷，无则 null",',
    '            "sentences": [{"quote": "原文关键句片段", "role": "thesis|evidence|hinge|normal", "label": "简短角色标", "isCoreSkeleton": true}]',
    '          }',
    '        ],',
    '        "argumentGraph": {',
    '          "nodes": [{"id": "n1", "label": "节点简述", "type": "thesis|evidence|turning|event|character|conclusion", "layerIndex": 0}],',
    '          "edges": [{"from": "n1", "to": "n2", "relation": "因果|转折|递进|对比|并列|映衬|伏笔"}]',
    '        }',
    '      }',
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

  const genre = normalizeClassicalGenre(obj.genre || obj.structureModel || '');
  const structObj = obj.structure && typeof obj.structure === 'object' ? obj.structure : null;
  const explicitNullStruct = Object.prototype.hasOwnProperty.call(obj, 'structure') && obj.structure === null;
  const hasExplicitStructFields = Boolean(
    structObj ||
    (Array.isArray(obj.layers) && obj.layers.length) ||
    (obj.argumentGraph && typeof obj.argumentGraph === 'object')
  );
  const isArgumentative = typeof obj.isArgumentative === 'boolean'
    ? obj.isArgumentative
    : explicitNullStruct
      ? false
      : genre === 'argument'
        ? true
        : (genre === 'biography' || genre === 'narrative')
          ? false
          : hasExplicitStructFields;

  const preserveStruct = isArgumentative || (typeof obj.isArgumentative !== 'boolean' && !explicitNullStruct && hasExplicitStructFields);
  const srcStruct = structObj || obj;
  const layers = preserveStruct && Array.isArray(srcStruct.layers) ? srcStruct.layers : [];
  const argumentGraph = preserveStruct && srcStruct.argumentGraph && typeof srcStruct.argumentGraph === 'object' ? srcStruct.argumentGraph : null;
  const summary = preserveStruct ? String(srcStruct.summary || '').trim() : '';
  const thesis = preserveStruct ? String(srcStruct.thesis || summary || '').trim() : '';
  const flowChain = preserveStruct && Array.isArray(srcStruct.flowChain)
    ? srcStruct.flowChain.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  const boneProfile = preserveStruct && srcStruct.boneProfile && typeof srcStruct.boneProfile === 'object' ? srcStruct.boneProfile : null;
  const thread = preserveStruct ? (String(srcStruct.thread || '').trim() || (flowChain.length ? flowChain.join(' → ') : '')) : '';

  const questionTraps = (Array.isArray(obj.questionTraps) ? obj.questionTraps : [])
    .filter((q) => q && typeof q === 'object')
    .map((q) => ({
      label: String(q.label || q.q || '题目排雷').trim(),
      trap: String(q.trap || q.note || q.text || '').trim(),
      linkedTerm: String(q.linkedTerm || '').trim(),
    }))
    .filter((q) => q.trap);

  const label = String(obj.label || (idx === 0 ? '全文' : `材料${idx + 1}`)).trim();
  const title = String(obj.title || (label !== '全文' ? label : '未命名文言文精读')).trim();
  const source = String(obj.source || '').trim();
  const structure = isArgumentative
    ? {
        summary,
        thesis,
        thread,
        flowChain,
        boneProfile,
        layers,
        layerTitles: layers.map((l) => String(l?.title || '').trim()),
        argumentGraph,
      }
    : null;

  return {
    label,
    title,
    source,
    genre,
    isArgumentative,
    includeInLibrary: isArgumentative,
    points,
    structure,
    summary,
    thesis,
    thread,
    flowChain,
    layers,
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
    (m) => m.points.length || m.layers.length || m.argumentGraph || m.summary || m.flowChain.length
  );
  if (!hasAnyContent) {
    return { ok: false, error: '未提取到有效的文言文精读字段（points / layers / argumentGraph 均为空）' };
  }

  const primary = materials.find((m) => m.isArgumentative) || materials[0];
  const allPoints = materials.flatMap((m) => m.points);

  return {
    ok: true,
    data: {
      title: String(obj.title || primary.title || '未命名文言文精读').trim(),
      source: String(obj.source || primary.source || '').trim(),
      genre: primary.genre,
      isArgumentative: primary.isArgumentative,
      summary: primary.summary,
      thesis: primary.thesis,
      flowChain: primary.flowChain,
      layers: primary.layers,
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

  const normGenre = normalizeClassicalGenre(parsed.genre || parsed.structureModel || '');
  const flowChain = Array.isArray(parsed.flowChain) ? parsed.flowChain.map((s) => String(s || '').trim()).filter(Boolean) : [];
  const layers = Array.isArray(parsed.layers) ? parsed.layers : [];
  const layerTitles = Array.isArray(parsed.layerTitles) && parsed.layerTitles.length
    ? parsed.layerTitles
    : layers.map((ly) => String(ly?.title || '').trim());

  const passage = {
    id,
    title: parsed.title,
    source: parsed.source || '',
    genre: normGenre,
    structureModel: normGenre,
    thesis: String(parsed.thesis || '').trim(),
    thread: String(parsed.thread || '').trim() || (flowChain.length ? flowChain.join(' → ') : ''),
    summary: parsed.summary || '',
    flowChain,
    layers,
    layerTitles,
    argumentGraph: parsed.argumentGraph && typeof parsed.argumentGraph === 'object' ? parsed.argumentGraph : null,
    boneProfile: parsed.boneProfile && typeof parsed.boneProfile === 'object' ? parsed.boneProfile : null,
    whiteZoneNote: parsed.whiteZoneNote || '',
    questionTraps: parsed.questionTraps || [],
    rawText: String(rawText || '').trim(),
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
      const passage = await saveClassicalPassage(
        {
          title: resolvedTitle,
          source: matSource,
          genre: mat.genre || mat.structureModel || (mat.isArgumentative ? 'argument' : ''),
          structureModel: mat.genre || mat.structureModel || (mat.isArgumentative ? 'argument' : ''),
          thesis: struct.thesis || mat.thesis || '',
          thread: struct.thread || mat.thread || '',
          summary: struct.summary || mat.summary || '',
          flowChain: Array.isArray(struct.flowChain) ? struct.flowChain : (Array.isArray(mat.flowChain) ? mat.flowChain : []),
          layers: Array.isArray(struct.layers) ? struct.layers : (Array.isArray(mat.layers) ? mat.layers : []),
          layerTitles: Array.isArray(struct.layerTitles) ? struct.layerTitles : undefined,
          argumentGraph: struct.argumentGraph || mat.argumentGraph || null,
          boneProfile: struct.boneProfile || mat.boneProfile || null,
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
