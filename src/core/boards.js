/**
 * 全学科板块分类（「我的题库」双层筛选 + 知识库标签共用）
 */
import { inferSubject } from './schema.js';

export const SUBJECT_BOARDS = {
  physics: [
    { key: '力学', keywords: ['力学', '牛顿', '受力', '板块', '斜面', '摩擦', '弹簧', '能量', '功能'] },
    { key: '曲线运动', keywords: ['曲线', '圆周', '平抛', '抛体', '天体', '万有引力'] },
    { key: '动量', keywords: ['动量', '碰撞', '冲量'] },
    { key: '电场', keywords: ['电场', '电势', '电容', '静电'] },
    { key: '磁场', keywords: ['磁场', '洛伦兹', '带电粒子', '动态圆'] },
    { key: '电磁感应', keywords: ['电磁感应', '切割', '楞次', '感应', '收尾速度'] },
  ],
  math: [
    { key: '函数与导数', keywords: ['函数', '导数', '单调', '极值', '切线', '零点', '凹凸'] },
    { key: '解析几何', keywords: ['解析几何', '椭圆', '双曲线', '抛物线', '圆锥曲线', '直线', '斜率', '弦长', '轨迹', '中点'] },
    { key: '立体几何', keywords: ['立体几何', '正方体', '长方体', '棱锥', '棱柱', '截面', '二面角', '线面角', '空间向量'] },
    { key: '三角与向量', keywords: ['三角', '正弦', '余弦', '向量', '单位圆', '解三角形', '相位'] },
    { key: '数列与不等式', keywords: ['数列', '等差', '等比', '递推', '放缩', '不等式', '基本不等式'] },
    { key: '概率统计', keywords: ['概率', '期望', '方差', '分布', '排列', '组合', '统计'] },
  ],
  english: [
    { key: '阅读理解', keywords: ['阅读', '主旨', '推断', '细节', '态度', '段落', 'reading'] },
    { key: '完形填空', keywords: ['完形', '语境', '词汇辨析', 'cloze'] },
    { key: '语法填空', keywords: ['语法', '从句', '非谓语', '时态', '语态', '倒装'] },
    { key: '七选五', keywords: ['七选五', '衔接', '过渡句', '段首句'] },
    { key: '写作表达', keywords: ['作文', '读后续写', '应用文', '高分句型'] },
  ],
  chinese: [
    { key: '现代文阅读', keywords: ['现代文', '信息类', '文学类', '小说', '散文', '论证'] },
    { key: '文言文阅读', keywords: ['文言', '实词', '虚词', '断句', '翻译', '传记'] },
    { key: '古诗词鉴赏', keywords: ['古诗', '诗词', '意象', '典故', '炼字', '手法'] },
    { key: '语言文字运用', keywords: ['成语', '病句', '修辞', '补写', '语用'] },
  ],
};

// 保留 BOARDS 导出，向下兼容
export const BOARDS = SUBJECT_BOARDS.physics;

export const OTHER_BOARD = '其他';

export function getBoardsForSubject(subject) {
  if (!subject || subject === 'all') {
    return Object.values(SUBJECT_BOARDS).flat();
  }
  return SUBJECT_BOARDS[subject] || SUBJECT_BOARDS.physics;
}

/**
 * 返回一道题所属的全部专题板块（可多选）
 */
export function classifyBoards(rec) {
  const meta = rec?.data?.meta || rec?.meta || {};
  const subject = inferSubject(rec);
  const modules = Array.isArray(meta.modules) ? meta.modules : [];
  const hay = [meta.title || rec?.title || '', ...modules].join(' ');
  const set = new Set();
  const domain = rec?.domain || meta.domain;

  // 按 domain 预置主专题
  if (domain === 'mechanics') set.add('力学');
  if (domain === 'em_field') set.add('磁场');
  if (domain === 'em_induction') set.add('电磁感应');
  if (domain === 'math_conic') set.add('解析几何');
  if (domain === 'math_func') set.add('函数与导数');
  if (domain === 'math_solid') set.add('立体几何');
  if (domain === 'math_trig_vec') set.add('三角与向量');
  if (domain === 'en_reading') set.add('阅读理解');
  if (domain === 'en_cloze') set.add('完形填空');
  if (domain === 'cn_modern') set.add('现代文阅读');
  if (domain === 'cn_classical') set.add('文言文阅读');

  const list = getBoardsForSubject(subject);
  for (const b of list) {
    if (b.keywords.some((k) => hay.includes(k))) set.add(b.key);
  }
  if (set.size === 0) set.add(OTHER_BOARD);
  return set;
}

export const SUBJECT_PRESET_TAGS = {
  physics: [
    ...SUBJECT_BOARDS.physics.map((b) => b.key),
    '板块模型', '圆周运动', '能量守恒', '动量守恒', '弹性碰撞', '磁场动态圆', '二级结论', '解题口诀',
  ],
  math: [
    ...SUBJECT_BOARDS.math.map((b) => b.key),
    '斜率范围', '动点轨迹', '切线放缩', '动态截面', '手拉手旋转', '韦达定理', '二级结论', '解题口诀',
  ],
  english: [
    ...SUBJECT_BOARDS.english.map((b) => b.key),
    '长难句拆解', '同义替换', '干扰项套路', '高频短语',
  ],
  chinese: [
    ...SUBJECT_BOARDS.chinese.map((b) => b.key),
    '答题模板', '表现手法', '文言实词', '设错类型',
  ],
};

export const PRESET_TAGS = [
  ...SUBJECT_PRESET_TAGS.physics,
  ...SUBJECT_PRESET_TAGS.math.filter((t) => !SUBJECT_PRESET_TAGS.physics.includes(t)),
];

export function getPresetTagsForSubject(subject) {
  if (!subject || subject === 'all') {
    return Array.from(new Set(Object.values(SUBJECT_PRESET_TAGS).flat()));
  }
  return SUBJECT_PRESET_TAGS[subject] || PRESET_TAGS;
}

export const TAG_KEYWORDS = {
  // 物理
  力学: ['牛顿', '受力', '摩擦', '弹簧', '斜面', '加速度'],
  曲线运动: ['圆周', '平抛', '抛体', '向心'],
  动量: ['动量', '碰撞', '冲量'],
  电场: ['电场', '电势', '电容'],
  磁场: ['磁场', '洛伦兹'],
  电磁感应: ['电磁感应', '切割', '导轨', '导体棒', '楞次'],
  板块模型: ['木板', '板块', '滑上', '长木板', '滑块'],
  圆周运动: ['圆弧', '圆周', '最高点', '最低点', '向心'],
  能量守恒: ['机械能', '能量', '动能', '势能', '热量'],
  动量守恒: ['动量守恒', '共速', '碰撞'],
  弹性碰撞: ['弹性', '碰撞'],
  磁场动态圆: ['动态圆', '各个方向', '各方向', '发射', '磁场', '粒子'],
  // 数学
  函数与导数: ['导数', '极值', '单调', '切线', '零点', 'f(x)'],
  解析几何: ['椭圆', '双曲线', '抛物线', '圆锥曲线', '斜率', '弦长', '中点', '韦达'],
  立体几何: ['正方体', '棱锥', '棱柱', '截面', '二面角', '线面'],
  三角与向量: ['三角函数', '正弦', '余弦', '向量', '单位圆'],
  数列与不等式: ['数列', '等差', '等比', '不等式', '放缩'],
  概率统计: ['概率', '期望', '方差', '分布列'],
  斜率范围: ['斜率', '过定点', '旋转直线', '相切'],
  动点轨迹: ['动点', '轨迹', '中点', '瓜豆'],
  动态截面: ['截面', '正方体', '五边形', '平面截'],
  // 英语
  阅读理解: ['阅读理解', '主旨', '推断', 'paragraph', 'author'],
  完形填空: ['完形', '语境', 'cloze'],
  语法填空: ['从句', '非谓语', '时态', '虚拟语气'],
  长难句拆解: ['长难句', '定语从句', '状语从句'],
  // 语文
  现代文阅读: ['现代文', '小说', '散文', '论证', '结构作用'],
  文言文阅读: ['文言', '实词', '虚词', '断句'],
  古诗词鉴赏: ['诗词', '意象', '典故', '炼字'],
};

export function inferSubjectFromText(text) {
  const t = String(text || '');
  if (!t.trim()) return 'physics';
  const scores = { physics: 0, math: 0, english: 0, chinese: 0 };
  for (const [subj, boards] of Object.entries(SUBJECT_BOARDS)) {
    for (const b of boards) {
      for (const kw of b.keywords) {
        if (t.includes(kw)) scores[subj] += 2;
      }
    }
  }
  if (/洛伦兹|安培力|重力|摩擦因数|木板|滑块|动能定理/.test(t)) scores.physics += 4;
  if (/椭圆|抛物线|双曲线|导数|切线|正方体|截面|韦达|斜率|f\(x\)|sin|cos/.test(t)) scores.math += 4;
  if (/[A-Za-z]{10,}|完形|阅读理解|长难句/.test(t)) scores.english += 4;
  if (/文言|古诗|散文|小说|修辞|论证|意象/.test(t)) scores.chinese += 4;

  const best = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  return best && best[1] > 0 ? best[0] : 'physics';
}

export function inferTagsFromText(text, subject = null) {
  const t = String(text || '');
  if (!t.trim()) return [];
  const allowed = subject && subject !== 'all' ? new Set(getPresetTagsForSubject(subject)) : null;
  const out = [];
  for (const [tag, kws] of Object.entries(TAG_KEYWORDS)) {
    if (allowed && !allowed.has(tag)) continue;
    const hits = kws.filter((k) => t.includes(k)).length;
    if (hits >= 1 || t.includes(tag)) out.push(tag);
  }
  return out;
}
