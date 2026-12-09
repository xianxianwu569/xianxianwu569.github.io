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

/**
 * 学科标识归一化别名表。
 *
 * 【为什么需要】前台错题的 `meta.subject` 可能是中文（「数学」），而后台题库包
 * `full_md_books.json` 用的是英文键（`math` / `physics` / `chinese`），书名目录还可能
 * 带后缀（`math_daoshu`）。若检索时直接 `===` 比较，同科题会被整科过滤掉。
 * 这里统一把各种写法收敛到 SUBJECTS 的 4 个标准键。
 */
const SUBJECT_ALIASES = new Map([
  // 物理
  ['物理', 'physics'], ['physics', 'physics'], ['phy', 'physics'], ['physic', 'physics'],
  ['wl', 'physics'], ['物理经典名题', 'physics'],
  // 数学
  ['数学', 'math'], ['math', 'math'], ['maths', 'math'], ['math_daoshu', 'math'],
  ['daoshu', 'math'], ['数学导数', 'math'], ['shuxue', 'math'],
  // 语文
  ['语文', 'chinese'], ['chinese', 'chinese'], ['cn', 'chinese'], ['yuwen', 'chinese'],
  ['cn_part1', 'chinese'], ['cn_part2', 'chinese'], ['chinese_part1', 'chinese'],
  // 英语
  ['英语', 'english'], ['english', 'english'], ['en', 'english'], ['yingyu', 'english'],
]);

/**
 * 把任意学科写法归一化为标准键；无法识别时返回 null（调用方自行兜底）。
 * @param {unknown} raw
 * @returns {string|null}
 */
export function normalizeSubjectKey(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (SUBJECT_MAP.has(s)) return s;
  const lower = s.toLowerCase();
  if (SUBJECT_ALIASES.has(lower)) return SUBJECT_ALIASES.get(lower);
  // 「数学导数」「物理·电磁」这类带后缀的写法：取前缀标准键
  for (const { key, label } of SUBJECTS) {
    if (lower.startsWith(key) || s.startsWith(label)) return key;
  }
  return null;
}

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
    const normStr = normalizeSubjectKey(input);
    if (normStr) return normStr;
    if (DOMAIN_CONFIG[input]) return DOMAIN_CONFIG[input].subject;
    return 'physics';
  }
  const explicit = input.subject || input.meta?.subject || input.data?.meta?.subject;
  const normExplicit = normalizeSubjectKey(explicit);
  if (normExplicit) return normExplicit;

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
      // 审题问题字段归一：whiteboardTag / answerSentenceIds / errorType / correction
      // AI 输出的键名可能漂移，这里统一收敛，缺白板标签时给出占位（避免白板整栏空白）
      for (const stepObj of data.calculation.audit) {
        if (!stepObj || typeof stepObj !== 'object') continue;
        if (!Array.isArray(stepObj.questions)) stepObj.questions = [];
        for (const q of stepObj.questions) {
          if (!q || typeof q !== 'object') continue;
          if (!q.id) q.id = `A${Math.floor(Math.random() * 900 + 100)}`;
          if (!Array.isArray(q.options)) q.options = [];

          // 白板标签：兼容 column/label 与别名（whiteboardTag / whiteboard / boardTag）
          // 完整归一（含 unlockTags / highlights 派生）由 whiteboard-data.js 负责，
          // 这里只做最小收敛，保证落库数据干净。
          const wb = q.whiteboardTag || q.whiteboard || q.boardTag;
          if (wb && typeof wb === 'object') {
            const label = String(wb.label ?? wb.text ?? wb.name ?? '').trim();
            const column = String(wb.column ?? wb.col ?? wb.key ?? '').trim();
            q.whiteboardTag = label ? { column, label } : null;
          } else if (typeof wb === 'string' && wb.trim()) {
            q.whiteboardTag = { column: '', label: wb.trim() };
          } else {
            q.whiteboardTag = null;
          }

          // 一题多点亮：unlockTags / highlights 也归一成 {column,label} 数组
          const extra = [];
          for (const src of [q.unlockTags, q.highlights]) {
            if (!src) continue;
            const items = Array.isArray(src) ? src : String(src).split(/[;；,，\n]/);
            for (const it of items) {
              if (!it) continue;
              if (typeof it === 'object') {
                const label = String(it.label ?? it.text ?? it.name ?? it.content ?? '').trim();
                if (!label) continue;
                const column = String(it.column ?? it.col ?? it.key ?? '').trim();
                extra.push({ column, label });
              } else {
                const s = String(it).trim();
                if (!s) continue;
                const m = s.match(/^([A-Za-z一-龥]+)\s*[:：]\s*(.+)$/);
                if (m) extra.push({ column: m[1].trim(), label: m[2].trim() });
                else extra.push({ column: '', label: s });
              }
            }
          }
          if (extra.length) q.unlockTags = extra;

          // 句子选择型问题的答案句 id
          if (!Array.isArray(q.answerSentenceIds)) {
            q.answerSentenceIds = [];
          }

          // 选项的错因与三段式纠偏
          // correct（是否正确）前端靠它判对错：优先用 AI 直接给的；
          // 没给时按题面给的 answer / answerKey / correctAnswer 反推，
          // 实在推不出就保持 undefined（前端按「未判定」处理，不瞎猜）
          const answerKeys = [];
          for (const src of [q.answer, q.answerKey, q.correctAnswer, q.correctOption]) {
            if (!src) continue;
            if (Array.isArray(src)) answerKeys.push(...src.map((k) => String(k).trim()));
            else if (typeof src === 'string') answerKeys.push(src.trim());
          }
          for (const opt of q.options) {
            if (!opt || typeof opt !== 'object') continue;
            if (opt.errorType) opt.errorType = normalizeErrorType(opt.errorType);
            if (opt.correction && typeof opt.correction === 'object') {
              const c = opt.correction;
              c.diagnosis = String(c.diagnosis ?? c.why ?? c.issue ?? '').trim();
              c.principle = String(c.principle ?? c.rule ?? c.theory ?? '').trim();
              c.action = String(c.action ?? c.next ?? c.todo ?? '').trim();
            }
            if (typeof opt.correct !== 'boolean' && answerKeys.length) {
              opt.correct = answerKeys.includes(String(opt.key ?? '').trim());
            }
          }
        }
      }
      // 物理计算大题：白板三列兜底（对象与状态 / 几何·场区 / 接触·受力·边界回路）
      // 若 AI 只给了部分列，这里补齐缺列占位，避免「我的审题白板」出现整列空白
      const wbCols = getDomainConfig(data.meta.domain).whiteboardCols.map((c) => c.key);
      const physicsWbCols = ['object', 'geometry', 'contact'];
      const needWbCols =
        data.meta.subject === 'physics' && wbCols.length >= 3
          ? physicsWbCols.filter((k) => wbCols.includes(k))
          : [];
      if (needWbCols.length) {
        const colHas = new Set();
        const collectCols = (items) => {
          for (const it of items || []) {
            if (!it) continue;
            const c = String(it.column ?? it.col ?? it.key ?? '').trim();
            if (c) colHas.add(c);
          }
        };
        for (const stepObj of data.calculation.audit) {
          for (const q of stepObj?.questions || []) {
            if (q?.whiteboardTag) collectCols([q.whiteboardTag]);
            collectCols(q?.unlockTags);
          }
        }
        collectCols(data.problem?.whiteboard);
        collectCols(data.problem?.boardItems);
        collectCols(data.problem?.clues);

        const missing = needWbCols.filter((c) => !colHas.has(c));
        if (missing.length) {
          const placeholder = {
            object: '对象与状态',
            geometry: '几何关系',
            contact: '接触与受力',
          };
          const firstQ = data.calculation.audit.find((s) => (s?.questions || []).length)?.questions?.[0];
          for (const col of missing) {
            const tag = { column: col, label: placeholder[col] || '待补充', placeholder: true };
            if (firstQ) {
              firstQ.unlockTags = Array.isArray(firstQ.unlockTags) ? firstQ.unlockTags : [];
              firstQ.unlockTags.push(tag);
            } else {
              data.problem = data.problem && typeof data.problem === 'object' ? data.problem : {};
              data.problem.whiteboard = Array.isArray(data.problem.whiteboard) ? data.problem.whiteboard : [];
              data.problem.whiteboard.push(tag);
            }
          }
        }
      }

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
      // 推演步骤归一：equations 的键名漂移（tex/latex/expr）与 terms 缺失
      for (const st of data.calculation.derivation.steps) {
        if (!st || typeof st !== 'object') continue;
        if (!Array.isArray(st.equations)) st.equations = [];

        // 临界检验卡：Prompt 契约用 item / derivation / conclusion；
        // 历史 AI 产物写的是 condition，兼容进来，避免「检验项」「判据推导」两栏空白
        if (!Array.isArray(st.criticalChecks)) st.criticalChecks = [];
        for (const cc of st.criticalChecks) {
          if (!cc || typeof cc !== 'object') continue;
          if (!cc.item) {
            const alt = cc.condition ?? cc.criticalCondition ?? cc.checkItem ?? cc.item2;
            if (typeof alt === 'string' && alt.trim()) cc.item = alt.trim();
          }
          if (!cc.derivation) {
            const alt = cc.judgement ?? cc.judge ?? cc.derivationDetail ?? cc.reason;
            if (typeof alt === 'string' && alt.trim()) cc.derivation = alt.trim();
          }
          if (!cc.conclusion) {
            const alt = cc.conclude ?? cc.result;
            if (typeof alt === 'string' && alt.trim()) cc.conclusion = alt.trim();
          }
        }

        // 思维追问：契约要求 q（问题）+ a（答案）两个键；
        // 历史 Prompt 的示例把「追问内容」写进了 a（只有 a、没有 q），
        // 那样前端会渲染成「思维追问：undefined」。这里按旧语义把 a 迁到 q。
        if (!Array.isArray(st.probes)) st.probes = [];
        for (const pr of st.probes) {
          if (!pr || typeof pr !== 'object') continue;
          const altQ = pr.question ?? pr.prompt ?? pr.stem;
          if (!pr.q && typeof altQ === 'string' && altQ.trim()) pr.q = altQ.trim();
          if (!pr.q && typeof pr.a === 'string' && pr.a.trim()) {
            pr.q = pr.a.trim();
            pr.a = '';
          }
          if (!pr.a) {
            const altA = pr.answer ?? pr.response ?? pr.answerText;
            if (typeof altA === 'string' && altA.trim()) pr.a = altA.trim();
          }
        }

        for (const eq of st.equations) {
          if (!eq || typeof eq !== 'object') continue;
          if (!eq.kind) eq.kind = 'algebra';
          // 公式内容统一收敛到 tex（前端也做了兜底，这里让落库数据更干净）
          if (!eq.tex) {
            const alt = eq.latex ?? eq.expr ?? eq.formula ?? eq.math ?? eq.content;
            if (typeof alt === 'string' && alt.trim()) eq.tex = alt.trim();
          }
          if (Array.isArray(eq.terms)) {
            for (const t of eq.terms) {
              if (!t || typeof t !== 'object') continue;
              if (!t.tex) {
                const alt = t.latex ?? t.expr ?? t.formula ?? t.math ?? t.symbol ?? t.content;
                if (typeof alt === 'string' && alt.trim()) t.tex = alt.trim();
              }
            }
          }
        }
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
      // 选项分析：verdict（该选项是否正确）前端靠它上色，
      // 没给时按 choice.answer 反推；仍推不出就保持 undefined
      for (const ana of data.choice.optionAnalyses) {
        if (!ana || typeof ana !== 'object') continue;
        if (ana.errorType) ana.errorType = normalizeErrorType(ana.errorType);
        if (typeof ana.verdict !== 'boolean' && data.choice.answer.length) {
          ana.verdict = data.choice.answer.map((k) => String(k).trim()).includes(String(ana.key ?? '').trim());
        }
      }
    }
  }

  if (!Array.isArray(data.reviewCards)) data.reviewCards = [];
  if (!Array.isArray(data.knowledgeRefs)) data.knowledgeRefs = [];

  if (errors.length > 0) {
    return { ok: false, errors, warnings };
  }
  return { ok: true, data, warnings, errors: [] };
}
