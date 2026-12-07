/**
 * 错题公式、知识点与数学触发表自动提取与分组规范（全学科兼容）
 * 四大高价值记忆维度：
 * 1. 触发信号表（trigger）：你看到什么裸题信号 → 必须想到什么工具与止损（源自《数学解题大法》锚点复盘卡）
 * 2. 方法要点（method）：判断标志、对象与过程怎样选，什么时候该想到它
 * 3. 定义与公式（formula）：定义、公式及其成立条件、易混淆的量
 * 4. 题型结论与思想（conclusion）：二级结论、临界判据与易错排雷
 */
import { inferSubject, getSubjectLabel } from './schema.js';

export const CARD_GROUPS = [
  {
    key: '触发信号表',
    aliases: ['锚点卡', '锚点复盘卡', '触发信号表', '触发表'],
    desc: '剥离章节标题的裸题条件反射：左看信号，右想工具与止损',
    cls: 'c-trigger',
    colQ: '你看到（裸题信号）',
    colA: '你必须想到（工具与止损）',
  },
  {
    key: '方法要点',
    aliases: ['方法类', '方法要点', '解题技巧', '答题模板'],
    desc: '判断标志、对象与过程怎样选，什么时候该想到它',
    cls: 'c-method',
  },
  {
    key: '定义与公式',
    aliases: ['原理类', '定义与公式', '公式与定义', '高频词句与语法', '实词/手法概念'],
    desc: '定义、公式及其成立条件、易混淆的量',
    cls: 'c-principle',
  },
  {
    key: '题型结论与思想',
    aliases: ['思想动机类', '题型结论与思想', '二级结论', '易错思想', '干扰项套路', '设错与审题坑'],
    desc: '二级结论、临界判据与为什么容易掉坑',
    cls: 'c-motive',
  },
];

export function normalizeCardCategory(raw) {
  const s = String(raw || '').trim();
  for (const g of CARD_GROUPS) {
    if (g.key === s || g.aliases.includes(s)) return g.key;
  }
  if (s.includes('信号') || s.includes('触发') || s.includes('锚点')) return '触发信号表';
  if (s.includes('公式') || s.includes('原理') || s.includes('定义') || s.includes('语法') || s.includes('实词')) return '定义与公式';
  if (s.includes('方法') || s.includes('步骤') || s.includes('策略') || s.includes('技巧') || s.includes('模板')) return '方法要点';
  return '题型结论与思想';
}

function inferTopic(text, modules = [], subject = 'physics') {
  const s = String(text || '');
  const known = [
    '板块模型', '圆周运动', '动量守恒', '能量守恒', '磁场动态圆',
    '带电粒子运动', '电磁感应', '受力分析', '平抛运动', '万有引力',
    '电场', '恒定电路', '牛顿定律', '机械振动',
    '解析几何', '函数与导数', '立体几何', '动态截面', '动点轨迹',
    '点差法', '韦达定理', '斜率范围', '切线方程', '三角与向量', '数列与不等式', '概率统计',
    '阅读理解', '完形填空', '语法填空', '长难句拆解', '现代文阅读', '文言文阅读', '古诗词鉴赏',
  ];
  for (const k of known) {
    if (s.includes(k)) return k;
  }
  if (subject === 'math') {
    if (s.includes('椭圆') || s.includes('抛物线') || s.includes('双曲线') || s.includes('斜率') || s.includes('弦长') || s.includes('中点')) return '解析几何';
    if (s.includes('截面') || s.includes('正方体') || s.includes('棱锥') || s.includes('面面平行')) return '立体几何';
    if (s.includes('导数') || s.includes('切线') || s.includes('极值')) return '函数与导数';
    if (s.includes('单位圆') || s.includes('正弦') || s.includes('向量')) return '三角与向量';
  }
  if (s.includes('木板') || s.includes('滑出') || s.includes('相对位移')) return '板块模型';
  if (s.includes('圆弧') || s.includes('向心') || s.includes('支持力')) return '圆周运动';
  if (s.includes('动量') || s.includes('冲量')) return '动量守恒';
  if (s.includes('动态圆') || s.includes('优弧') || s.includes('劣弧') || s.includes('发射角') || s.includes('弦长')) return '磁场动态圆';
  if (s.includes('周期') || s.includes('磁场') || s.includes('洛伦兹')) return '磁场';
  return (modules && modules[0]) || `${getSubjectLabel(subject)}综合`;
}

/**
 * 从题目 JSON 中自动提取结构化自测要点（含数学锚点复盘卡 → 触发信号表）
 */
export function extractCardsFromProblem(problemData) {
  const meta = problemData?.meta || {};
  const pid = meta.id;
  const subject = inferSubject(problemData);
  const pTitle = meta.title || '未命名题目';
  const modules = Array.isArray(meta.modules) ? meta.modules : [];
  const out = [];
  const seenQ = new Set();

  const push = (id, rawCat, q, a, topic) => {
    const cleanQ = String(q || '').trim();
    const cleanA = String(a || '').trim();
    if (!cleanQ || !cleanA || seenQ.has(cleanQ)) return;
    seenQ.add(cleanQ);
    out.push({
      id: `${pid}::${id}`,
      problemId: pid,
      subject,
      problemTitle: pTitle,
      category: normalizeCardCategory(rawCat),
      topic: (topic || inferTopic(`${cleanQ} ${cleanA}`, modules, subject)).trim(),
      q: cleanQ,
      a: cleanA,
    });
  };

  // 0. 优先提取数学锚点复盘卡（mathBook.anchorCards）入「触发信号表」
  for (const ac of problemData?.mathBook?.anchorCards || []) {
    push(ac.id || `AC${out.length + 1}`, '触发信号表', ac.signal, ac.tool, ac.topic);
  }

  // 1. 读取题目自带的 reviewCards
  for (const rc of problemData?.reviewCards || []) {
    push(rc.id || `R${out.length + 1}`, rc.category, rc.q, rc.a, rc.topic);
  }

  // 2. 若大题原始规律方程中存在尚未覆盖的高价值公式，自动补充到「定义与公式」
  const steps = problemData?.calculation?.derivation?.steps || [];
  let eqIdx = 1;
  for (const st of steps) {
    for (const eq of st.equations || []) {
      if (eq.kind !== 'law' || !Array.isArray(eq.terms) || !eq.terms.length) continue;
      if (eqIdx > 3) break;
      const formula = eq.terms.map((t) => t.tex).join(' ');
      const header = eq.header || {};
      const proc = [header.object, header.process].filter(Boolean).join(' · ');
      const ref = header.reference ? `（条件/基准：${header.reference}）` : '';
      const lawNoun = subject === 'math' ? '核心公式/方程' : '原始物理方程';
      const qText = proc ? `「${proc}」对应的${lawNoun}是什么？` : `${st.title}的${lawNoun}是什么？`;
      const aText = `$${formula}$${ref}`;
      const alreadyMentioned = out.some((c) => c.a.includes(formula.slice(0, 8)));
      if (!alreadyMentioned) {
        push(`EQ${eqIdx}`, '定义与公式', qText, aText, inferTopic(`${proc} ${st.title}`, modules, subject));
        eqIdx++;
      }
    }
  }

  // 3. 若小题 modeling.laws 中有核心公式且未被覆盖，自动补充到「定义与公式」
  const laws = problemData?.choice?.modeling?.laws || [];
  if (laws.length && !out.some((c) => c.category === '定义与公式')) {
    const modelName = problemData?.choice?.modeling?.motherModel || pTitle;
    push(
      'LAW1',
      '定义与公式',
      `「${modelName}」的核心公式/判据组是什么？`,
      laws.join('；'),
      inferTopic(modelName, modules, subject)
    );
  }

  return out;
}
