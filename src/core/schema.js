/**
 * 统一全学科题目 JSON Schema 校验、缺省归一化与学科/领域元数据
 * 支持学科：physics（物理）| math（数学）| english（英语）| chinese（语文）
 * 100% 向下兼容已有无 subject 字段的物理题目数据。
 */
import { uid } from './dom.js';

export const SUBJECTS = [
  { key: 'physics', label: '物理', short: '物', badgeCls: 'pill-pine' },
  { key: 'math', label: '数学', short: '数', badgeCls: 'pill-math' },
  { key: 'english', label: '英语', short: '英', badgeCls: 'pill-lang' },
  { key: 'chinese', label: '语文', short: '语', badgeCls: 'pill-lang' },
];

export const SUBJECT_MAP = new Map(SUBJECTS.map((s) => [s.key, s]));

export const ERROR_TYPES = ['知识盲区', '审题失误', '检索失败', '执行崩溃'];

export const CALC_FAULT_TYPES = ['符号错误', '通分约分', '分类讨论漏情况', '代入抄错'];

export function normalizeErrorType(raw) {
  const s = String(raw || '').trim();
  if (!s) return '审题失误';
  if (s === '知识盲区' || s.includes('盲区') || s.includes('概念')) return '知识盲区';
  if (s === '审题失误' || s === '审题提取失误' || s.includes('审题') || s.includes('漏看')) return '审题失误';
  if (s === '检索失败' || s.includes('检索') || s.includes('联想') || s.includes('调用')) return '检索失败';
  if (s === '执行崩溃' || s === '建模与习惯错误' || s.includes('执行') || s.includes('计算') || s.includes('崩溃') || s.includes('建模') || s.includes('习惯')) return '执行崩溃';
  return ERROR_TYPES.includes(s) ? s : '审题失误';
}

export const DOMAIN_CONFIG = {
  // ===== 物理 =====
  mechanics: {
    subject: 'physics',
    label: '力学综合',
    auditTabs: [
      { key: 'sketch', label: '画简图' },
      { key: 'object', label: '查物体' },
      { key: 'geometry', label: '标几何' },
      { key: 'contact', label: '看接触' },
      { key: 'model', label: '分模型' },
    ],
    whiteboardCols: [
      { key: 'object', label: '对象与状态' },
      { key: 'geometry', label: '几何关系' },
      { key: 'contact', label: '接触与受力' },
    ],
  },
  em_field: {
    subject: 'physics',
    label: '带电粒子电磁场',
    auditTabs: [
      { key: 'sketch', label: '画简图' },
      { key: 'object', label: '查粒子' },
      { key: 'geometry', label: '标场区' },
      { key: 'contact', label: '看边界' },
      { key: 'model', label: '分模型' },
    ],
    whiteboardCols: [
      { key: 'object', label: '粒子与状态' },
      { key: 'geometry', label: '场区分布' },
      { key: 'contact', label: '边界与约束' },
    ],
  },
  em_induction: {
    subject: 'physics',
    label: '电磁感应',
    auditTabs: [
      { key: 'sketch', label: '画简图' },
      { key: 'object', label: '查杆框' },
      { key: 'geometry', label: '标场区' },
      { key: 'contact', label: '看回路' },
      { key: 'model', label: '分模型' },
    ],
    whiteboardCols: [
      { key: 'object', label: '杆框与状态' },
      { key: 'geometry', label: '场区与导轨' },
      { key: 'contact', label: '回路与安培力' },
    ],
  },

  // ===== 数学（精简 3 步：画草图 | 抓条件 | 定方法 + 2 栏白板） =====
  math_conic: {
    subject: 'math',
    label: '解析几何',
    auditTabs: [
      { key: 'sketch', label: '画草图' },
      { key: 'geometry', label: '抓条件' },
      { key: 'model', label: '定方法' },
    ],
    whiteboardCols: [
      { key: 'object', label: '关键条件与变量' },
      { key: 'contact', label: '临界与范围' },
    ],
  },
  math_func: {
    subject: 'math',
    label: '函数与导数',
    auditTabs: [
      { key: 'sketch', label: '画草图' },
      { key: 'geometry', label: '抓条件' },
      { key: 'model', label: '定方法' },
    ],
    whiteboardCols: [
      { key: 'object', label: '函数与单调性' },
      { key: 'contact', label: '定义域与临界' },
    ],
  },
  math_solid: {
    subject: 'math',
    label: '立体几何',
    auditTabs: [
      { key: 'sketch', label: '画草图' },
      { key: 'geometry', label: '抓条件' },
      { key: 'model', label: '定方法' },
    ],
    whiteboardCols: [
      { key: 'object', label: '点线面关系' },
      { key: 'contact', label: '截面与范围' },
    ],
  },
  math_trig_vec: {
    subject: 'math',
    label: '三角与向量',
    auditTabs: [
      { key: 'sketch', label: '画草图' },
      { key: 'geometry', label: '抓条件' },
      { key: 'model', label: '定方法' },
    ],
    whiteboardCols: [
      { key: 'object', label: '角与向量关系' },
      { key: 'contact', label: '取值边界' },
    ],
  },
  math_visual: {
    subject: 'math',
    label: '数形结合',
    auditTabs: [
      { key: 'sketch', label: '画草图' },
      { key: 'geometry', label: '抓条件' },
      { key: 'model', label: '定方法' },
    ],
    whiteboardCols: [
      { key: 'object', label: '对象与参数' },
      { key: 'contact', label: '边界与范围' },
    ],
  },

  // ===== 英语 =====
  en_reading: {
    subject: 'english',
    label: '英语阅读',
    auditTabs: [
      { key: 'sketch', label: '划题眼' },
      { key: 'object', label: '回原文' },
      { key: 'geometry', label: '析句法' },
      { key: 'contact', label: '排干扰' },
      { key: 'model', label: '悟套路' },
    ],
    whiteboardCols: [
      { key: 'object', label: '题干关键词' },
      { key: 'geometry', label: '原文定位句' },
      { key: 'contact', label: '逻辑与陷阱' },
    ],
  },
  en_cloze: {
    subject: 'english',
    label: '完形与语法',
    auditTabs: [
      { key: 'sketch', label: '划题眼' },
      { key: 'object', label: '回语境' },
      { key: 'geometry', label: '析搭配' },
      { key: 'contact', label: '排干扰' },
      { key: 'model', label: '悟套路' },
    ],
    whiteboardCols: [
      { key: 'object', label: '语境线索' },
      { key: 'geometry', label: '语法结构' },
      { key: 'contact', label: '易混辨析' },
    ],
  },

  // ===== 语文 =====
  cn_modern: {
    subject: 'chinese',
    label: '现代文阅读',
    auditTabs: [
      { key: 'sketch', label: '审题干' },
      { key: 'object', label: '定区间' },
      { key: 'geometry', label: '提要点' },
      { key: 'contact', label: '辨手法' },
      { key: 'model', label: '组范答' },
    ],
    whiteboardCols: [
      { key: 'object', label: '题目要求' },
      { key: 'geometry', label: '原文依据' },
      { key: 'contact', label: '手法与主旨' },
    ],
  },
  cn_classical: {
    subject: 'chinese',
    label: '古诗文阅读',
    auditTabs: [
      { key: 'sketch', label: '审题干' },
      { key: 'object', label: '断句义' },
      { key: 'geometry', label: '提要点' },
      { key: 'contact', label: '辨典故' },
      { key: 'model', label: '组范答' },
    ],
    whiteboardCols: [
      { key: 'object', label: '实词与句式' },
      { key: 'geometry', label: '情感意象' },
      { key: 'contact', label: '设错与陷阱' },
    ],
  },
};

export function getSubjectConfig(subject) {
  return SUBJECT_MAP.get(subject) || SUBJECT_MAP.get('physics');
}

export function getSubjectLabel(subject) {
  return getSubjectConfig(subject).label;
}

export function inferSubject(input) {
  if (!input) return 'physics';
  if (typeof input === 'string') {
    if (SUBJECT_MAP.has(input)) return input;
    if (DOMAIN_CONFIG[input]) return DOMAIN_CONFIG[input].subject;
    return 'physics';
  }
  const explicit = input.subject || input.meta?.subject || input.data?.meta?.subject;
  if (explicit && SUBJECT_MAP.has(explicit)) return explicit;

  const domain = input.domain || input.meta?.domain || input.data?.meta?.domain;
  if (domain && DOMAIN_CONFIG[domain]) return DOMAIN_CONFIG[domain].subject;

  const meta = input.meta || input.data?.meta || {};
  const hay = [meta.title || input.title || '', ...(meta.modules || [])].join(' ');
  if (/椭圆|抛物线|双曲线|导数|切线|正方体|棱锥|截面|向量|数列|不等式|三角函数|解析几何|立体几何/.test(hay)) {
    return 'math';
  }
  if (/英语|完形|语法填空|长难句|阅读理解|七选五|[A-Za-z]{8,}/.test(hay)) {
    return 'english';
  }
  if (/语文|现代文|文言文|古诗词|散文|小说|修辞|论证/.test(hay)) {
    return 'chinese';
  }
  return 'physics';
}

export function defaultDomainForSubject(subject) {
  if (subject === 'math') return 'math_conic';
  if (subject === 'english') return 'en_reading';
  if (subject === 'chinese') return 'cn_modern';
  return 'mechanics';
}

export function getDomainConfig(domain) {
  return DOMAIN_CONFIG[domain] || DOMAIN_CONFIG.mechanics;
}

export function getTypeLabel(type) {
  if (type === 'calculation') return '解答大题';
  if (type === 'fill') return '填空小题';
  return '选择小题';
}

export function normalizeProblem(input) {
  const errors = [];
  const warnings = [];
  if (!input || typeof input !== 'object') {
    return { ok: false, errors: ['根对象为空'] };
  }

  const data = structuredClone(input);

  // meta
  data.meta = data.meta && typeof data.meta === 'object' ? data.meta : {};
  if (!data.meta.id) data.meta.id = uid('prob');
  data.meta.subject = inferSubject(data);
  if (!data.meta.title) {
    warnings.push('缺少标题，已使用默认标题');
    data.meta.title = `未命名${getSubjectLabel(data.meta.subject)}题目`;
  }
  if (!['calculation', 'choice', 'fill'].includes(data.meta.type)) {
    data.meta.type = data.calculation ? 'calculation' : 'choice';
  }
  if (!DOMAIN_CONFIG[data.meta.domain]) {
    data.meta.domain = defaultDomainForSubject(data.meta.subject);
  }
  if (!Array.isArray(data.meta.modules)) data.meta.modules = [getDomainConfig(data.meta.domain).label];
  if (!data.meta.difficulty) data.meta.difficulty = 3;

  // internalVerification
  data.internalVerification = data.internalVerification && typeof data.internalVerification === 'object'
    ? data.internalVerification
    : {
        knowns: [],
        processEquations: [],
        criticalChecks: [],
        dimensionCheck: '未提供验算记录',
        referenceConsistency: '未附参考答案',
        finalAnswers: [],
      };

  // problem
  data.problem = data.problem && typeof data.problem === 'object' ? data.problem : {};
  if (!Array.isArray(data.problem.sentences) || data.problem.sentences.length === 0) {
    if (typeof data.problem.stem === 'string' && data.problem.stem.trim()) {
      data.problem.sentences = [{ id: 'C1', text: data.problem.stem.trim() }];
    } else {
      errors.push('缺少题干句子 problem.sentences');
    }
  }
  if (!Array.isArray(data.problem.subQuestions)) data.problem.subQuestions = [];
  if (!Array.isArray(data.problem.options)) data.problem.options = [];

  // 分支校验
  if (data.meta.type === 'calculation') {
    if (!data.calculation || typeof data.calculation !== 'object') {
      errors.push('解答大题缺少 calculation 字段');
    } else {
      data.calculation.audit = Array.isArray(data.calculation.audit) ? data.calculation.audit : [];
      data.calculation.pitfallSummary = Array.isArray(data.calculation.pitfallSummary)
        ? data.calculation.pitfallSummary
        : [];
      data.calculation.modules = Array.isArray(data.calculation.modules) ? data.calculation.modules : [];
      data.calculation.derivation = data.calculation.derivation && typeof data.calculation.derivation === 'object'
        ? data.calculation.derivation
        : { steps: [] };
      if (!Array.isArray(data.calculation.derivation.steps)) {
        data.calculation.derivation.steps = [];
      }
    }
  } else {
    if (!data.choice || typeof data.choice !== 'object') {
      errors.push('选择/填空小题缺少 choice 字段');
    } else {
      data.choice.answer = Array.isArray(data.choice.answer) ? data.choice.answer : [];
      data.choice.auditGuide = Array.isArray(data.choice.auditGuide) ? data.choice.auditGuide : [];
      data.choice.modeling = data.choice.modeling || { motherModel: '', features: [], laws: [] };
      data.choice.optionAnalyses = Array.isArray(data.choice.optionAnalyses) ? data.choice.optionAnalyses : [];
      data.choice.methodSummary = data.choice.methodSummary || {
        knowledge: [],
        strategy: [],
        aiPerspective: [],
      };
    }
  }

  if (!Array.isArray(data.reviewCards)) data.reviewCards = [];
  if (!Array.isArray(data.knowledgeRefs)) data.knowledgeRefs = [];

  if (errors.length > 0) {
    return { ok: false, errors, warnings };
  }
  return { ok: true, data, warnings, errors: [] };
}
