/**
 * 思彦自学 · V1 封闭标准词典（可热插拔配置）
 * ---------------------------------------------------------------------------
 * 本文件是 V1 病灶 / 模型 / 工具标签的唯一封闭来源。业务代码只允许读取这里
 * 导出的常量与查询函数，禁止在各视图、引擎、统计模块里硬编码具体标签名。
 *
 * 替换词典时只需修改本文件与 assets/bank/bank_taxonomy_overlay.json，业务代码零改动。
 * 本文件为纯数据 + 纯函数，零依赖、零副作用，可在浏览器中直接以 ES Module 加载。
 *
 * Task 1A 边界：仅新建本文件与空映射占位文件，不接线、不改既有业务代码。
 */

export const DICTIONARY_VERSION = 'v1-draft';
export const DICTIONARY_SCOPE = 'closed';

/** 学科标准键与历史写法归一。 */
export const SUBJECT_KEYS = Object.freeze(['physics', 'math', 'chinese']);

export const SUBJECT_ALIASES = Object.freeze({
  物理: 'physics',
  physics: 'physics',
  phy: 'physics',
  数学: 'math',
  math: 'math',
  math_daoshu: 'math',
  语文: 'chinese',
  chinese: 'chinese',
  cn: 'chinese',
  cn_part1: 'chinese',
  cn_part2: 'chinese'
});

export function normalizeSubjectKey(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  return SUBJECT_ALIASES[raw] || SUBJECT_ALIASES[String(value ?? '').trim()] || null;
}

/**
 * 强制病灶枚举：全站只认以下 7 个代码，禁止自由文本标签。
 * A/B/C 为主类，P1~P4 为可叠加的过程级细分。
 */
export const PATHOLOGIES = Object.freeze([
  Object.freeze({ code: 'A_knowledge', label: '知识缺口', group: 'knowledge', allowFreeText: false }),
  Object.freeze({ code: 'B_retrieval', label: '检索触发失败', group: 'retrieval', allowFreeText: false }),
  Object.freeze({ code: 'C_execution', label: '执行动作失误', group: 'execution', allowFreeText: false }),
  Object.freeze({ code: 'P1_model', label: '模型识别偏差', group: 'process', allowFreeText: false }),
  Object.freeze({ code: 'P2_process', label: '过程链条断裂', group: 'process', allowFreeText: false }),
  Object.freeze({ code: 'P3_tool', label: '工具选用偏差', group: 'process', allowFreeText: false }),
  Object.freeze({ code: 'P4_calc', label: '计算与表达失误', group: 'process', allowFreeText: false })
]);

export const PATHOLOGY_CODES = Object.freeze(PATHOLOGIES.map((item) => item.code));

/**
 * 客观星级只表示结构拼装复杂度，不作为流转 / 难度路由依据。
 */
export const DIFFICULTY_SCALE = Object.freeze([
  Object.freeze({ level: 1, star: '★1', name: '单点直给', description: '一步直给，无隐藏接口', routingBasis: false }),
  Object.freeze({ level: 2, star: '★2', name: '标准单模', description: '单一标准模型，路径唯一', routingBasis: false }),
  Object.freeze({ level: 3, star: '★3', name: '单模伪装或单接口', description: '表面伪装，或一个局部接口参与', routingBasis: false }),
  Object.freeze({ level: 4, star: '★4', name: '多过程耦合', description: '两个及以上过程耦合', routingBasis: false }),
  Object.freeze({ level: 5, star: '★5', name: '无模型或极端压轴', description: '无现成模型或极端综合', routingBasis: false })
]);

export const DIFFICULTY_LEVELS = Object.freeze(DIFFICULTY_SCALE.map((item) => item.level));

/**
 * 外置只读覆盖层允许校准的字段。覆盖层永不写回 full_md_books.json。
 */
export const BANK_OVERLAY_FIELDS = Object.freeze([
  'topicDomain',
  'leadModel',
  'supportModels',
  'tools',
  'knowledgePoints',
  'difficulty',
  'skeleton'
]);

/* -------------------------------------------------------------------------- */
/* 物理：8 大表面伪装专题 / 26 个标准主角模型 / 15 个标准配角接口或动作        */
/* -------------------------------------------------------------------------- */

const PHYSICS_TOPICS = Object.freeze([
  Object.freeze({
    id: 'p_mech_objects',
    name: '力学对象与连接体',
    leadModels: Object.freeze(['斜面滑块', '传送带', '板块相对滑动', '绳杆滑轮连接体'])
  }),
  Object.freeze({
    id: 'p_projectile_circle',
    name: '抛体与圆周运动',
    leadModels: Object.freeze(['平抛类抛体', '一般圆周运动', '竖直面圆周', '天体与卫星'])
  }),
  Object.freeze({
    id: 'p_momentum_energy',
    name: '动量与能量过程',
    leadModels: Object.freeze(['碰撞', '弹簧与振动', '波与振动'])
  }),
  Object.freeze({
    id: 'p_electrostatics_circuit',
    name: '静电场与电路',
    leadModels: Object.freeze(['静电场与电势', '电容与充放电', '直流电路', '交流电有效值'])
  }),
  Object.freeze({
    id: 'p_fields_particles',
    name: '带电粒子与场',
    leadModels: Object.freeze(['带电粒子在电场偏转', '带电粒子在磁场圆周', '带电粒子在复合场运动'])
  }),
  Object.freeze({
    id: 'p_induction',
    name: '电磁感应与交流',
    leadModels: Object.freeze(['导轨棒与线框', '变化磁场感生电动势', '自感与互感', '变压器与输电'])
  }),
  Object.freeze({
    id: 'p_thermal_optics',
    name: '热学与几何光学',
    leadModels: Object.freeze(['气体与热学', '光学几何'])
  }),
  Object.freeze({
    id: 'p_atomic_unmodeled',
    name: '原子物理与无模型压轴',
    leadModels: Object.freeze(['原子与核', '无模型'])
  })
]);

const PHYSICS_SUPPORT_MODELS = Object.freeze([
  '受力分析',
  '正交分解',
  '相对运动',
  '关联速度',
  '图像斜率',
  '图像面积',
  '图像截距',
  '斜面滑块',
  '平抛类抛体',
  '竖直面圆周',
  '弹簧与振动',
  '传送带',
  '磁场找圆心',
  '临界条件',
  '功能关系'
]);

export const PHYSICS_LEAD_MODELS = Object.freeze(
  PHYSICS_TOPICS.flatMap((topic) => Array.from(topic.leadModels))
);

/* -------------------------------------------------------------------------- */
/* 数学：8 大表面伪装专题 / 36 个核心破题工具 / 12 个跨专题配角接口或动作      */
/* -------------------------------------------------------------------------- */

const MATH_TOPICS = Object.freeze([
  Object.freeze({
    id: 'm_function_basic',
    name: '函数基本性质',
    leadModels: Object.freeze([
      '函数单调性与极值最值',
      '函数零点与交点个数',
      '函数奇偶性与对称',
      '指数对数幂比较',
      '函数图像变换'
    ])
  }),
  Object.freeze({
    id: 'm_derivative',
    name: '导数与不等式',
    leadModels: Object.freeze([
      '导数切线与公切线',
      '导数含参分类讨论',
      '导数极值点偏移',
      '导数同构与指对放缩',
      '导数恒成立与能成立',
      '导数零点定理与单调性'
    ])
  }),
  Object.freeze({
    id: 'm_sequence',
    name: '数列',
    leadModels: Object.freeze([
      '等差等比通项与求和',
      '递推数列构造',
      '数列不等式放缩',
      '数列单调性与最值',
      '数列前n项和分析'
    ])
  }),
  Object.freeze({
    id: 'm_conic',
    name: '圆锥曲线',
    leadModels: Object.freeze([
      '椭圆联立与弦长',
      '双曲线离心率',
      '抛物线焦点弦',
      '圆锥曲线定点定值',
      '轨迹方程'
    ])
  }),
  Object.freeze({
    id: 'm_line_circle',
    name: '直线与圆',
    leadModels: Object.freeze(['直线与圆位置关系', '圆的切线与弦', '参数方程与极坐标'])
  }),
  Object.freeze({
    id: 'm_trig_vector',
    name: '三角与向量',
    leadModels: Object.freeze([
      '三角恒等变换',
      '解三角形',
      '正弦型图像与性质',
      '平面向量数量积',
      '向量最值与范围'
    ])
  }),
  Object.freeze({
    id: 'm_solid',
    name: '立体几何',
    leadModels: Object.freeze(['空间向量建系', '线面平行与垂直', '二面角与距离', '体积与表面积'])
  }),
  Object.freeze({
    id: 'm_probability',
    name: '概率统计与复数',
    leadModels: Object.freeze(['概率与分布列', '统计图表与回归', '复数运算与几何意义'])
  })
]);

const MATH_SUPPORT_MODELS = Object.freeze([
  '分类讨论',
  '数形结合',
  '换元与构造',
  '参数分离',
  '恒成立转化',
  '主元切换',
  '放缩尺度控制',
  '向量坐标化',
  '建系与投影',
  '韦达定理与判别式',
  '基本不等式',
  '特殊值排除'
]);

export const MATH_LEAD_MODELS = Object.freeze(MATH_TOPICS.flatMap((topic) => Array.from(topic.leadModels)));

/* -------------------------------------------------------------------------- */
/* 语文：阅读层 9 反常 / 文言 6 母模（预埋） / 交付层 A~J 十类错因（默认折叠） */
/* -------------------------------------------------------------------------- */

const CHINESE_READING_ANOMALIES = Object.freeze([
  Object.freeze({ code: 'R1', name: '用词反常', note: '词语搭配偏离常规语感' }),
  Object.freeze({ code: 'R2', name: '搭配反常', note: '主谓、动宾等组合异常' }),
  Object.freeze({ code: 'R3', name: '语序反常', note: '成分倒装或非常规位置' }),
  Object.freeze({ code: 'R4', name: '句式反常', note: '长短、整散、疑问句式的刻意变化' }),
  Object.freeze({ code: 'R5', name: '修辞反常', note: '比喻、通感、反复等的非常规使用' }),
  Object.freeze({ code: 'R6', name: '逻辑反常', note: '表面矛盾或跳跃的语义关系' }),
  Object.freeze({ code: 'R7', name: '视角反常', note: '叙述人称或观察位置的切换' }),
  Object.freeze({ code: 'R8', name: '时空反常', note: '时序、空间尺度的压缩与错位' }),
  Object.freeze({ code: 'R9', name: '情感反常', note: '情感色彩与语境的背离' })
]);

const CHINESE_CLASSICAL_ARCHETYPES = Object.freeze([
  Object.freeze({ code: 'C1', name: '起承转合式', reservedFor: 'v2' }),
  Object.freeze({ code: 'C2', name: '对比论证式', reservedFor: 'v2' }),
  Object.freeze({ code: 'C3', name: '层层递进式', reservedFor: 'v2' }),
  Object.freeze({ code: 'C4', name: '举例论证式', reservedFor: 'v2' }),
  Object.freeze({ code: 'C5', name: '引用论证式', reservedFor: 'v2' }),
  Object.freeze({ code: 'C6', name: '假设反问式', reservedFor: 'v2' })
]);

const CHINESE_WRITING_FAULTS = Object.freeze([
  Object.freeze({ code: 'A', name: '审题偏题' }),
  Object.freeze({ code: 'B', name: '中心不明' }),
  Object.freeze({ code: 'C', name: '论据不足' }),
  Object.freeze({ code: 'D', name: '论证无序' }),
  Object.freeze({ code: 'E', name: '分析浅表' }),
  Object.freeze({ code: 'F', name: '语言空泛' }),
  Object.freeze({ code: 'G', name: '句式杂糅' }),
  Object.freeze({ code: 'H', name: '衔接生硬' }),
  Object.freeze({ code: 'I', name: '素材陈旧' }),
  Object.freeze({ code: 'J', name: '卷面与规范失误' })
]);

/* -------------------------------------------------------------------------- */
/* 统一导出                                                                    */
/* -------------------------------------------------------------------------- */

export const PHYSICS = Object.freeze({
  key: 'physics',
  label: '物理',
  topics: PHYSICS_TOPICS,
  leadModels: PHYSICS_LEAD_MODELS,
  supportModels: PHYSICS_SUPPORT_MODELS
});

export const MATH = Object.freeze({
  key: 'math',
  label: '数学',
  topics: MATH_TOPICS,
  leadModels: MATH_LEAD_MODELS,
  supportModels: MATH_SUPPORT_MODELS
});

export const CHINESE = Object.freeze({
  key: 'chinese',
  label: '语文',
  readingLayer: Object.freeze({
    anomalies: CHINESE_READING_ANOMALIES,
    classicalArchetypes: CHINESE_CLASSICAL_ARCHETYPES
  }),
  deliveryLayer: Object.freeze({
    defaultCollapsed: true,
    faults: CHINESE_WRITING_FAULTS
  })
});

export const DICTIONARY = Object.freeze({
  version: DICTIONARY_VERSION,
  scope: DICTIONARY_SCOPE,
  subjects: Object.freeze({ physics: PHYSICS, math: MATH, chinese: CHINESE }),
  pathologies: PATHOLOGIES,
  pathologyCodes: PATHOLOGY_CODES,
  difficultyScale: DIFFICULTY_SCALE,
  bankOverlayFields: BANK_OVERLAY_FIELDS
});

/** 按学科键取配置；未知学科返回 null，不抛错，便于前台静默降级。 */
export function getSubjectDictionary(subject) {
  const key = normalizeSubjectKey(subject);
  return key ? DICTIONARY.subjects[key] : null;
}

/** 判断某个标签是否属于指定学科、指定字段的封闭集合。 */
export function isClosedTag(subject, field, value) {
  const dict = getSubjectDictionary(subject);
  if (!dict || value == null) return false;
  const pool = field === 'leadModel'
    ? dict.leadModels
    : field === 'supportModels' || field === 'supportModel'
      ? dict.supportModels
      : field === 'pathology'
        ? PATHOLOGY_CODES
        : null;
  return Array.isArray(pool) && pool.includes(String(value));
}

/** 封闭校验：命中返回原值，未命中抛错，供数据层与单测显式使用。 */
export function assertClosedTag(subject, field, value) {
  if (!isClosedTag(subject, field, value)) {
    throw new Error(`[taxonomy-dictionary] 非封闭标签：${field} = ${String(value)}（subject=${String(subject)}）`);
  }
  return value;
}

/** 生成一条空覆盖层条目，字段口径与 BANK_OVERLAY_FIELDS 完全一致。 */
export function createEmptyOverlayEntry() {
  return {
    topicDomain: null,
    leadModel: null,
    supportModels: [],
    tools: [],
    knowledgePoints: [],
    difficulty: null,
    skeleton: null
  };
}

/* 词典规模自检：防止后续替换配置时悄悄漏项。 */
if (PHYSICS.topics.length !== 8 || PHYSICS.leadModels.length !== 26 || PHYSICS.supportModels.length !== 15) {
  throw new Error('[taxonomy-dictionary] 物理词典规模应为 8 专题 / 26 主角 / 15 配角');
}
if (MATH.topics.length !== 8 || MATH.leadModels.length !== 36 || MATH.supportModels.length !== 12) {
  throw new Error('[taxonomy-dictionary] 数学词典规模应为 8 专题 / 36 工具 / 12 配角');
}
if (
  CHINESE.readingLayer.anomalies.length !== 9 ||
  CHINESE.readingLayer.classicalArchetypes.length !== 6 ||
  CHINESE.deliveryLayer.faults.length !== 10
) {
  throw new Error('[taxonomy-dictionary] 语文词典规模应为 9 反常 / 6 母模 / 10 错因');
}

export default DICTIONARY;
