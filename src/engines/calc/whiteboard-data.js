/**
 * 审题白板数据归一（APP_SPEC §5.2.1）
 *
 * 背景：「我的审题白板」显示「已点亮 0/0」，是因为白板标签数组为空。
 * 根因是 AI 输出与电子书录入的字段名不统一：
 *   - 主白板数组：problem.whiteboard / problem.boardItems / problem.clues
 *   - 审题训练节点：calculation.audit[] / problem.readingTraining
 *   - 节点内的标签：whiteboardTag / boardTag / unlockTags / highlights
 *   - 列名：object / geometry / contact，也可能是 objectState / contactForce 等语义名
 *
 * 本模块把这些来源统一收敛成一份标签清单：
 *   [{ qid, column, label, source }]
 * 前端白板组件据此渲染，保证「总数与实际训练节点一致」，不再出现 0/0。
 */

/** 列 key 的别名表：语义名 → 白板列 key */
const COLUMN_ALIASES = {
  object: 'object',
  objectstate: 'object',
  objects: 'object',
  '对象': 'object',
  '状态': 'object',
  '对象与状态': 'object',
  '对象与参数': 'object',
  '粒子与状态': 'object',
  '杆框与状态': 'object',
  '题干关键词': 'object',
  '语境线索': 'object',
  '题目要求': 'object',
  '实词与句式': 'object',

  geometry: 'geometry',
  geom: 'geometry',
  '几何': 'geometry',
  '场区': 'geometry',
  '几何关系': 'geometry',
  '几何与场区': 'geometry',
  '场区分布': 'geometry',
  '场区与导轨': 'geometry',
  '点线面关系': 'geometry',
  '角与向量关系': 'geometry',
  '原文定位句': 'geometry',
  '语法结构': 'geometry',
  '原文依据': 'geometry',
  '情感意象': 'geometry',

  contact: 'contact',
  contactforce: 'contact',
  contactforces: 'contact',
  force: 'contact',
  '接触': 'contact',
  '受力': 'contact',
  '接触与受力': 'contact',
  '边界与约束': 'contact',
  '回路与安培力': 'contact',
  '定义域与临界': 'contact',
  '截面与范围': 'contact',
  '取值边界': 'contact',
  '边界与范围': 'contact',
  '临界与范围': 'contact',
  '逻辑与陷阱': 'contact',
  '易混辨析': 'contact',
  '手法与主旨': 'contact',
  '设错与陷阱': 'contact',

  model: 'model',
  '分模型': 'model',
  '建模': 'model',
};

/** 把任意列名写法归一到白板列 key；无法识别时返回 null */
export function normalizeColumnKey(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (COLUMN_ALIASES[s]) return COLUMN_ALIASES[s];
  const lower = s.toLowerCase().replace(/[\s_-]/g, '');
  if (COLUMN_ALIASES[lower]) return COLUMN_ALIASES[lower];
  // 包含匹配（应对 "对象与状态 object" 这类混合写法）
  for (const [alias, key] of Object.entries(COLUMN_ALIASES)) {
    if (alias.length >= 2 && s.includes(alias)) return key;
  }
  return null;
}

/** 取第一个非空的字符串 */
function firstText(...vals) {
  for (const v of vals) {
    if (v === null || v === undefined) continue;
    const s = String(v).trim();
    if (s) return s;
  }
  return '';
}

/**
 * 从单个审题节点里提取白板标签。
 * 兼容：whiteboardTag / boardTag / unlockTags / highlights
 */
function extractTagsFromQuestion(q, index) {
  if (!q || typeof q !== 'object') return [];
  const out = [];
  const qid = firstText(q.id, q.qid, q.questionId) || `wb-${index}`;

  const push = (column, label) => {
    const lab = firstText(label);
    if (!lab) return;
    out.push({ qid, column, label: lab, source: 'audit' });
  };
  // 1) 结构化的 whiteboardTag / boardTag
  const tag = q.whiteboardTag || q.boardTag || q.whiteboard;
  if (tag && typeof tag === 'object') {
    const col = normalizeColumnKey(tag.column ?? tag.col ?? tag.key ?? tag.category);
    const label = firstText(tag.label, tag.text, tag.name, tag.content, tag.value);
    if (label) push(col, label);
  } else if (typeof tag === 'string' && tag.trim()) {
    // 形如 "object:对象与状态" 或 "对象与状态"
    const m = tag.match(/^([A-Za-z一-龥]+)\s*[:：]\s*(.+)$/);
    if (m) {
      const col = normalizeColumnKey(m[1]);
      push(col, m[2]);
    } else {
      push(null, tag);
    }
  }

  // 2) unlockTags / highlights（数组或字符串）
  const listSources = [
    ['unlockTags', q.unlockTags],
    ['highlights', q.highlights],
    ['tags', q.tags],
  ];
  for (const [srcName, val] of listSources) {
    if (!val) continue;
    const items = Array.isArray(val) ? val : String(val).split(/[;；,，\n]/);
    for (const it of items) {
      if (it && typeof it === 'object') {
        const col = normalizeColumnKey(it.column ?? it.col ?? it.key ?? it.category);
        const label = firstText(it.label, it.text, it.name, it.content, it.value);
        if (label) {
          out.push({ qid, column: col, label, source: it.placeholder ? 'placeholder' : srcName });
        }
      } else {
        const s = String(it).trim();
        if (!s) continue;
        const m = s.match(/^([A-Za-z一-龥]+)\s*[:：]\s*(.+)$/);
        if (m) {
          const col = normalizeColumnKey(m[1]);
          out.push({ qid, column: col, label: m[2].trim(), source: srcName });
        } else {
          out.push({ qid, column: null, label: s, source: srcName });
        }
      }
    }
  }

  return out;
}

/**
 * 从主白板数组里提取标签。
 * 兼容：problem.whiteboard / problem.boardItems / problem.clues / calculation.whiteboard
 */
function extractTagsFromBoardArray(arr, sourceName) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  arr.forEach((it, i) => {
    if (!it) return;
    if (typeof it === 'string') {
      const s = it.trim();
      if (!s) return;
      const m = s.match(/^([A-Za-z一-龥]+)\s*[:：]\s*(.+)$/);
      if (m) out.push({ qid: `board-${i}`, column: normalizeColumnKey(m[1]), label: m[2].trim(), source: sourceName });
      else out.push({ qid: `board-${i}`, column: null, label: s, source: sourceName });
      return;
    }
    if (typeof it !== 'object') return;
    const col = normalizeColumnKey(it.column ?? it.col ?? it.key ?? it.category ?? it.type);
    const label = firstText(it.label, it.text, it.name, it.content, it.value, it.title);
    if (!label) return;
    const qid = firstText(it.id, it.qid, it.questionId) || `board-${i}`;
    out.push({
      qid,
      column: col,
      label,
      source: it.placeholder ? 'placeholder' : sourceName,
    });
  });
  return out;
}

/**
 * 找到审题训练节点数组（兼容多种字段名）
 *
 * 与 audit.js 的取数优先级保持一致：calculation.audit 优先，
 * 其次 problem.readingTraining / readingTraining / problem.audit。
 */
export function findReadingTrainingNodes(problemData) {
  const cands = [
    problemData?.calculation?.audit,
    problemData?.problem?.readingTraining,
    problemData?.readingTraining,
    problemData?.calculation?.readingTraining,
    problemData?.problem?.audit,
    problemData?.audit,
  ];
  for (const c of cands) {
    if (Array.isArray(c) && c.length) return c;
  }
  return [];
}

/**
 * 统计审题训练的题目节点总数（用于白板标签完全缺失时的兜底占位）
 */
export function collectTrainingNodeCount(problemData) {
  const nodes = findReadingTrainingNodes(problemData);
  let n = 0;
  for (const stepObj of nodes) {
    const qs = Array.isArray(stepObj?.questions) ? stepObj.questions : [];
    n += qs.length;
  }
  return n;
}

/**
 * 汇总全部应点亮的白板标签。
 *
 * 优先级：
 * 1. 主白板数组（problem.whiteboard / boardItems / clues / calculation.whiteboard）
 * 2. 审题训练节点的 whiteboardTag / boardTag
 * 3. 审题训练节点的 unlockTags / highlights
 *
 * 主白板数组非空时仍会补齐训练节点里缺失的标签（去重按 qid+label），
 * 保证总数与实际训练节点一致。
 *
 * @param {object} problemData
 * @param {string[]} validColumns 当前领域允许的列 key
 * @returns {{qid:string, column:string, label:string, source:string}[]}
 */
export function collectWhiteboardTags(problemData, validColumns = []) {
  const allowed = new Set(validColumns);
  const fallbackCol = validColumns[0] || 'object';

  const boardSources = [
    ['problem.whiteboard', problemData?.problem?.whiteboard],
    ['problem.boardItems', problemData?.problem?.boardItems],
    ['problem.clues', problemData?.problem?.clues],
    ['calculation.whiteboard', problemData?.calculation?.whiteboard],
    ['calculation.boardItems', problemData?.calculation?.boardItems],
  ];

  let tags = [];
  for (const [name, arr] of boardSources) {
    if (Array.isArray(arr) && arr.length) {
      const fromBoard = extractTagsFromBoardArray(arr, name).map((t) => ({
        ...t,
        // 主白板数组没有对应的审题节点可解锁 → 视为题目自带的静态白板数据
        fromAudit: false,
      }));
      tags = tags.concat(fromBoard);
    }
  }

  // 审题训练节点反推
  const nodes = findReadingTrainingNodes(problemData);
  const seen = new Set(tags.map((t) => `${t.qid}::${t.label}`));
  nodes.forEach((stepObj, si) => {
    const qs = Array.isArray(stepObj?.questions) ? stepObj.questions : [];
    qs.forEach((q, qi) => {
      for (const t of extractTagsFromQuestion(q, `${si}-${qi}`)) {
        const key = `${t.qid}::${t.label}`;
        if (seen.has(key)) continue;
        seen.add(key);
        tags.push({ ...t, fromAudit: true });
      }
    });
  });

  // 列名归一 + 兜底落首栏 + 去重
  const final = [];
  const usedKeys = new Set();
  for (const t of tags) {
    let col = t.column;
    if (col && allowed.size && !allowed.has(col)) col = null;
    if (!col) col = fallbackCol;
    const key = `${col}::${t.label}`;
    if (usedKeys.has(key)) continue;
    usedKeys.add(key);
    // 占位标签（前端/归一层补的缺列兜底）不参与点亮，仅占位显示
    const isPlaceholder = t.source === 'placeholder';
    final.push({ ...t, column: col, placeholder: isPlaceholder });
  }
  return final;
}
