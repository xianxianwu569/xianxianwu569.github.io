/**
 * 思彦自学 · V2.0 全仓唯一权威封闭标准词典
 * ---------------------------------------------------------------------------
 * 本文件是全仓物理、数学、语文四科的病灶 / 模型 / 诊断 / 体裁标签的唯一封闭来源。
 * 业务代码只允许读取这里导出的常量与查询函数，禁止在各视图、引擎、统计模块里硬编码第二套标签或关键词乱猜。
 *
 * 本文件为纯数据 + 纯函数，零依赖、零副作用，可在浏览器与 Node 单测中直接以 ES Module 加载。
 */

export const DICTIONARY_VERSION = 'v2.0';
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
  cn_part2: 'chinese',
});

export function normalizeSubjectKey(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  return SUBJECT_ALIASES[raw] || SUBJECT_ALIASES[String(value ?? '').trim()] || null;
}

/* -------------------------------------------------------------------------- */
/* 全局禁用空词（禁止用「粗心/马虎/大意/没看清」敷衍归因）                      */
/* -------------------------------------------------------------------------- */

export const BANNED_FAULT_WORDS = Object.freeze([
  '粗心',
  '马虎',
  '大意',
  '没看清',
  '粗心大意',
  '马虎了',
  '不细心',
]);

/** 判断文本是否包含禁用敷衍词；命中时返回首个命中的禁词，否则返回 null。 */
export function findBannedFaultWord(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  for (const w of BANNED_FAULT_WORDS) {
    if (s.includes(w)) return w;
  }
  return null;
}

export function containsBannedFaultWord(text) {
  return Boolean(findBannedFaultWord(text));
}

/** 物理「第一刀 / 正确触发路径」禁止仅填章节大词或泛词（必须写出可执行物理动作） */
export const PHYSICS_BANNED_VAGUE_FIRST_BLADES = Object.freeze([
  '牛顿定律',
  '牛顿第二定律',
  '能量守恒',
  '机械能守恒',
  '动能定理',
  '动量守恒',
  '受力分析',
  '受力平衡',
  '电磁感应',
  '功能关系',
  '运动学公式',
]);

/** 判断物理第一刀/触发路径是否只写了泛泛的章节大词而缺少具体动作 */
export function isVaguePhysicsFirstBlade(text) {
  const s = String(text ?? '')
    .replace(/[，。；：、,.!！?？\s【】\[\]「」()（）]/g, '')
    .replace(/^(?:用|采用|利用|应用|先用|直接用|列|列写|套用|根据|考虑|做)/, '')
    .replace(/(?:求解|解题|计算|即可|列式|方程|切入|处理)$/, '')
    .trim();
  if (!s) return false;
  return PHYSICS_BANNED_VAGUE_FIRST_BLADES.includes(s);
}

/** 数学前向搜索决策链禁用「马后炮」套话 */
export const MATH_BANNED_HINDSIGHT_WORDS = Object.freeze([
  '注意到',
  '不难发现',
  '易知',
  '显然可得',
  '显然有',
  '容易看出',
]);

export function findMathHindsightWord(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  for (const w of MATH_BANNED_HINDSIGHT_WORDS) {
    if (s.includes(w)) return w;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* 物理卡点与主病灶枚举（数学已彻底与物理 P1~P4 解耦）                          */
/* -------------------------------------------------------------------------- */

/** 物理 4 类过程卡点（严定中文定义，仅供物理学科使用） */
export const PHYSICS_FAULTS = Object.freeze([
  Object.freeze({
    code: 'P1_model',
    short: 'P1',
    label: '认不出模型',
    detail: '未能从题干伪装中辨认出主角模型或接口配角',
    group: 'process',
    subjectScope: 'physics',
    allowFreeText: false,
  }),
  Object.freeze({
    code: 'P2_process',
    short: 'P2',
    label: '切不对过程（切少/切多/切错位/忘衔接）',
    detail: '事件点漏切、多切、错位或遗漏段间物理量衔接',
    group: 'process',
    subjectScope: 'physics',
    allowFreeText: false,
  }),
  Object.freeze({
    code: 'P3_tool',
    short: 'P3',
    label: '选错工具',
    detail: '未按所求倒推最省力定律（如能用动量/能量却硬上牛顿运动学）',
    group: 'process',
    subjectScope: 'physics',
    allowFreeText: false,
  }),
  Object.freeze({
    code: 'P4_calc',
    short: 'P4',
    label: '算错',
    detail: '方程列对但符号、矢量正负、联立消元或代数运算失误',
    group: 'process',
    subjectScope: 'physics',
    allowFreeText: false,
  }),
]);

/**
 * 全站病灶主类（A/B/C）+ 物理过程卡点（P1~P4）。
 * 数学不再绑定 P1~P4，改走独立 `MATH_DIAGNOSIS` 五格归因体系。
 */
export const PATHOLOGIES = Object.freeze([
  Object.freeze({ code: 'A_knowledge', label: 'A病 · 知识缺口', group: 'knowledge', subjectScope: 'all', allowFreeText: false }),
  Object.freeze({ code: 'B_retrieval', label: 'B病 · 检索触发失败', group: 'retrieval', subjectScope: 'all', allowFreeText: false }),
  Object.freeze({ code: 'C_execution', label: 'C病 · 执行动作失误', group: 'execution', subjectScope: 'all', allowFreeText: false }),
  ...PHYSICS_FAULTS,
]);

export const PATHOLOGY_CODES = Object.freeze(PATHOLOGIES.map((item) => item.code));

/** 按学科返回合法病灶选项（数学严格排除物理 P1~P4） */
export function getPathologiesForSubject(subject = 'physics') {
  const key = normalizeSubjectKey(subject);
  if (key === 'math') {
    return PATHOLOGIES.filter((p) => p.subjectScope === 'all');
  }
  return Array.from(PATHOLOGIES);
}

/**
 * 客观星级只表示结构拼装复杂度，不作为流转 / 难度路由依据。
 */
export const DIFFICULTY_SCALE = Object.freeze([
  Object.freeze({ level: 1, star: '★1', name: '单点直给', description: '一步直给，无隐藏接口', routingBasis: false }),
  Object.freeze({ level: 2, star: '★2', name: '标准单模', description: '单一标准模型，路径唯一', routingBasis: false }),
  Object.freeze({ level: 3, star: '★3', name: '单模伪装或单接口', description: '表面伪装，或一个局部接口参与', routingBasis: false }),
  Object.freeze({ level: 4, star: '★4', name: '多过程耦合', description: '两个及以上过程耦合', routingBasis: false }),
  Object.freeze({ level: 5, star: '★5', name: '无模型或极端压轴', description: '无现成模型或极端综合', routingBasis: false }),
]);

export const DIFFICULTY_LEVELS = Object.freeze(DIFFICULTY_SCALE.map((item) => item.level));

/**
 * 外置只读覆盖层允许校准的字段（10 项白名单）。覆盖层永不写回 full_md_books.json。
 *
 * 其中 skeleton / pitfalls / triggerSignals 三项必须使用高中一线教学的平实大白话：
 * 写清具体物理过程或代数变形动作（如「把 cos(1/k) 放大成 1−1/(2k²) 再相加」），
 * 严禁生造「尾和上界估值」「下界放缩」「逐项累加」等晦涩的大学学术缩写词或名词堆砌。
 */
export const BANK_OVERLAY_FIELDS = Object.freeze([
  'topicDomain',
  'leadModel',
  'supportModels',
  'tools',
  'knowledgePoints',
  'pitfalls',
  'triggerSignals',
  'difficulty',
  'skeleton',
  'examOrigin',
]);

/* -------------------------------------------------------------------------- */
/* 物理：完整 25+1 封闭模型库（按角色分组 role: lead/interface/standalone/topic/nomodel） */
/* -------------------------------------------------------------------------- */

export const NO_MODEL_SUBFAMILIES = Object.freeze([
  '纯运动学',
  '图像即模型',
  '新情境与超定条件',
]);

export const PHYSICS_MODEL_ROLE_META = Object.freeze({
  lead: Object.freeze({ key: 'lead', label: '核心主角', count: 6 }),
  interface: Object.freeze({ key: 'interface', label: '接口配角', count: 8 }),
  standalone: Object.freeze({ key: 'standalone', label: '独立小题主角', count: 3 }),
  topic: Object.freeze({ key: 'topic', label: '实验与专题小模型', count: 8 }),
  nomodel: Object.freeze({ key: 'nomodel', label: '兜底专项', count: 1 }),
});

/** 物理 25+1 = 26 个权威模型条目（唯一真源） */
export const PHYSICS_MODELS = Object.freeze([
  // 核心主角 (6)
  Object.freeze({ name: '导轨棒与线框', role: 'lead', tier: 'core_lead', groupLabel: '核心主角', topicId: 'p_induction' }),
  Object.freeze({ name: '带电粒子在磁场圆周', role: 'lead', tier: 'core_lead', groupLabel: '核心主角', topicId: 'p_fields_particles' }),
  Object.freeze({ name: '碰撞', role: 'lead', tier: 'core_lead', groupLabel: '核心主角', topicId: 'p_momentum_energy' }),
  Object.freeze({ name: '带电粒子在电场偏转', role: 'lead', tier: 'core_lead', groupLabel: '核心主角', topicId: 'p_fields_particles' }),
  Object.freeze({ name: '板块相对滑动', role: 'lead', tier: 'core_lead', groupLabel: '核心主角', topicId: 'p_mech_objects' }),
  Object.freeze({ name: '气体与热学', role: 'lead', tier: 'core_lead', groupLabel: '核心主角', topicId: 'p_thermal_optics' }),

  // 高频接口配角大卡 (4)
  Object.freeze({ name: '平抛类抛体', role: 'interface', tier: 'major_interface', groupLabel: '高频接口配角大卡', topicId: 'p_projectile_circle' }),
  Object.freeze({ name: '斜面滑块', role: 'interface', tier: 'major_interface', groupLabel: '高频接口配角大卡', topicId: 'p_mech_objects' }),
  Object.freeze({ name: '竖直面圆周', role: 'interface', tier: 'major_interface', groupLabel: '高频接口配角大卡', topicId: 'p_projectile_circle' }),
  Object.freeze({ name: '弹簧与振动', role: 'interface', tier: 'major_interface', groupLabel: '高频接口配角大卡', topicId: 'p_momentum_energy' }),

  // 独立小题主角 (3)
  Object.freeze({ name: '静电场与电势', role: 'standalone', tier: 'standalone_lead', groupLabel: '独立小题主角', topicId: 'p_electrostatics_circuit' }),
  Object.freeze({ name: '原子与核', role: 'standalone', tier: 'standalone_lead', groupLabel: '独立小题主角', topicId: 'p_atomic_unmodeled' }),
  Object.freeze({ name: '天体与卫星', role: 'standalone', tier: 'standalone_lead', groupLabel: '独立小题主角', topicId: 'p_projectile_circle' }),

  // 小卡接口配角 (4)
  Object.freeze({ name: '绳杆滑轮连接体', role: 'interface', tier: 'minor_interface', groupLabel: '小卡接口配角', topicId: 'p_mech_objects' }),
  Object.freeze({ name: '电容与充放电', role: 'interface', tier: 'minor_interface', groupLabel: '小卡接口配角', topicId: 'p_electrostatics_circuit' }),
  Object.freeze({ name: '一般圆周运动', role: 'interface', tier: 'minor_interface', groupLabel: '小卡接口配角', topicId: 'p_projectile_circle' }),
  Object.freeze({ name: '传送带', role: 'interface', tier: 'minor_interface', groupLabel: '小卡接口配角', topicId: 'p_mech_objects' }),

  // 实验与专题小模型 (8)
  Object.freeze({ name: '直流电路', role: 'topic', tier: 'topic_small', groupLabel: '实验与专题小模型', topicId: 'p_electrostatics_circuit' }),
  Object.freeze({ name: '变化磁场感生电动势', role: 'topic', tier: 'topic_small', groupLabel: '实验与专题小模型', topicId: 'p_induction' }),
  Object.freeze({ name: '单摆', role: 'topic', tier: 'topic_small', groupLabel: '实验与专题小模型', topicId: 'p_momentum_energy' }),
  Object.freeze({ name: '光学几何', role: 'topic', tier: 'topic_small', groupLabel: '实验与专题小模型', topicId: 'p_thermal_optics' }),
  Object.freeze({ name: '波与振动', role: 'topic', tier: 'topic_small', groupLabel: '实验与专题小模型', topicId: 'p_momentum_energy' }),
  Object.freeze({ name: '交流电有效值', role: 'topic', tier: 'topic_small', groupLabel: '实验与专题小模型', topicId: 'p_electrostatics_circuit' }),
  Object.freeze({ name: '变压器与输电', role: 'topic', tier: 'topic_small', groupLabel: '实验与专题小模型', topicId: 'p_induction' }),
  Object.freeze({ name: '自感与互感', role: 'topic', tier: 'topic_small', groupLabel: '实验与专题小模型', topicId: 'p_induction' }),

  // 兜底专项 (1)
  Object.freeze({
    name: '无模型题',
    role: 'nomodel',
    tier: 'nomodel',
    groupLabel: '兜底专项',
    topicId: 'p_atomic_unmodeled',
    subfamilies: NO_MODEL_SUBFAMILIES,
  }),
]);

export const PHYSICS_MODEL_BY_NAME = Object.freeze(
  Object.fromEntries(PHYSICS_MODELS.map((m) => [m.name, m]))
);

/** 物理模型按角色分层导出，便于 UI 分组呈现 */
export const PHYSICS_MODEL_GROUPS = Object.freeze([
  Object.freeze({ role: 'lead', tier: 'core_lead', label: '核心主角（6）', models: Object.freeze(PHYSICS_MODELS.filter((m) => m.role === 'lead').map((m) => m.name)) }),
  Object.freeze({ role: 'interface', tier: 'major_interface', label: '高频接口配角大卡（4）', models: Object.freeze(PHYSICS_MODELS.filter((m) => m.tier === 'major_interface').map((m) => m.name)) }),
  Object.freeze({ role: 'standalone', tier: 'standalone_lead', label: '独立小题主角（3）', models: Object.freeze(PHYSICS_MODELS.filter((m) => m.role === 'standalone').map((m) => m.name)) }),
  Object.freeze({ role: 'interface', tier: 'minor_interface', label: '小卡接口配角（4）', models: Object.freeze(PHYSICS_MODELS.filter((m) => m.tier === 'minor_interface').map((m) => m.name)) }),
  Object.freeze({ role: 'topic', tier: 'topic_small', label: '实验与专题小模型（8）', models: Object.freeze(PHYSICS_MODELS.filter((m) => m.role === 'topic').map((m) => m.name)) }),
  Object.freeze({ role: 'nomodel', tier: 'nomodel', label: '兜底专项（1）', models: Object.freeze(PHYSICS_MODELS.filter((m) => m.role === 'nomodel').map((m) => m.name)), subfamilies: NO_MODEL_SUBFAMILIES }),
]);

/** 仅用于向后兼容历史已存旧称（不作为关键词猜题表） */
export const PHYSICS_LEGACY_MODEL_ALIASES = Object.freeze({
  无模型: '无模型题',
  纯运动学: '无模型题',
  图像即模型: '无模型题',
  新情境与超定条件: '无模型题',
  带电粒子在复合场运动: '带电粒子在磁场圆周',
});

/** 严格封闭查表：输入精确词典名或历史兼容别名返回规范名，否则返回 null（绝不关键词乱猜） */
export function resolveClosedPhysicsModel(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (PHYSICS_MODEL_BY_NAME[s]) return s;
  if (PHYSICS_LEGACY_MODEL_ALIASES[s]) return PHYSICS_LEGACY_MODEL_ALIASES[s];
  return null;
}

const PHYSICS_TOPICS = Object.freeze([
  Object.freeze({
    id: 'p_mech_objects',
    name: '力学对象与连接体',
    leadModels: Object.freeze(['斜面滑块', '传送带', '板块相对滑动', '绳杆滑轮连接体']),
  }),
  Object.freeze({
    id: 'p_projectile_circle',
    name: '抛体与圆周运动',
    leadModels: Object.freeze(['平抛类抛体', '一般圆周运动', '竖直面圆周', '天体与卫星']),
  }),
  Object.freeze({
    id: 'p_momentum_energy',
    name: '动量与能量过程',
    leadModels: Object.freeze(['碰撞', '弹簧与振动', '单摆', '波与振动']),
  }),
  Object.freeze({
    id: 'p_electrostatics_circuit',
    name: '静电场与电路',
    leadModels: Object.freeze(['静电场与电势', '电容与充放电', '直流电路', '交流电有效值']),
  }),
  Object.freeze({
    id: 'p_fields_particles',
    name: '带电粒子与场',
    leadModels: Object.freeze(['带电粒子在电场偏转', '带电粒子在磁场圆周']),
  }),
  Object.freeze({
    id: 'p_induction',
    name: '电磁感应与交流',
    leadModels: Object.freeze(['导轨棒与线框', '变化磁场感生电动势', '自感与互感', '变压器与输电']),
  }),
  Object.freeze({
    id: 'p_thermal_optics',
    name: '热学与几何光学',
    leadModels: Object.freeze(['气体与热学', '光学几何']),
  }),
  Object.freeze({
    id: 'p_atomic_unmodeled',
    name: '原子物理与无模型专项',
    leadModels: Object.freeze(['原子与核', '无模型题']),
  }),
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
  '功能关系',
]);

export const PHYSICS_LEAD_MODELS = Object.freeze(
  PHYSICS_TOPICS.flatMap((topic) => Array.from(topic.leadModels))
);

/* -------------------------------------------------------------------------- */
/* 数学：独立诊断词典（五格归因 + 10 类运算故障 + 8 专题 36 工具 12 配角）       */
/* -------------------------------------------------------------------------- */

export const MATH_CALC_FAULTS = Object.freeze([
  '掉负号',
  '通分忘乘',
  '漏项',
  '指数错',
  '约分错',
  '根式错',
  '抄错行',
  '代入错',
  '平方忘平方',
  '下标错位',
]);

export const MATH_READING_FAULTS = Object.freeze([
  '漏读',
  '误读',
  '脑补',
  '错位',
]);

export const MATH_WRITING_FAULTS = Object.freeze([
  '缺综上',
  '缺n=1',
  '缺Δ>0',
  '缺相交',
  '缺取等',
]);

export const MATH_RETRIEVAL_FAULTS = Object.freeze([
  '没念头',
  '走两步卡住未换刀',
]);

export const MATH_KNOWLEDGE_FAULTS = Object.freeze([
  '概念定义覆盖洞',
  '定理公式记忆洞',
  '适用条件/边界遗漏',
]);

/** 数学五格归因体系（彻底独立于物理 P1~P4） */
export const MATH_FIVE_GRIDS = Object.freeze([
  Object.freeze({
    key: 'knowledge',
    code: 'M_knowledge',
    label: '知识（覆盖洞）',
    pathology: 'A_knowledge',
    desc: '定义、公式、定理或前提条件存在硬性覆盖洞',
    faults: MATH_KNOWLEDGE_FAULTS,
  }),
  Object.freeze({
    key: 'calc',
    code: 'M_calc',
    label: '运算（10 类可诊断故障）',
    pathology: 'C_execution',
    desc: '禁止写「粗心」，必须精确定位到 10 类可诊断运算故障之一',
    faults: MATH_CALC_FAULTS,
  }),
  Object.freeze({
    key: 'reading',
    code: 'M_reading',
    label: '审题',
    pathology: 'C_execution',
    desc: '条件获取阶段失真：漏读 / 误读 / 脑补 / 错位',
    faults: MATH_READING_FAULTS,
  }),
  Object.freeze({
    key: 'writing',
    code: 'M_writing',
    label: '书写规范',
    pathology: 'C_execution',
    desc: '解答过程丢步骤分：缺综上 / 缺n=1 / 缺Δ>0 / 缺相交 / 缺取等',
    faults: MATH_WRITING_FAULTS,
  }),
  Object.freeze({
    key: 'retrieval',
    code: 'M_retrieval',
    label: '检索决策',
    pathology: 'B_retrieval',
    desc: '前向搜索与换刀失败：没念头 / 走两步卡住未换刀',
    faults: MATH_RETRIEVAL_FAULTS,
  }),
]);

/** 数学审题 12+6 最贵限定词（12 个显性高频限定词 + 6 个隐含边界限定词） */
export const MATH_EXPENSIVE_QUALIFIERS = Object.freeze({
  explicit12: Object.freeze([
    '非负 / 正数 / 负实数',
    '正整数 / 整数 / 自然数',
    '不重合 / 互不相同 / 相异',
    '仅有一解 / 唯一 / 恰有',
    '至少 / 至多 / 不少于',
    '恒成立 / 存在 / 任意',
    '锐角 / 钝角 / 直角',
    '单调递增 / 严格单调',
    '不平行 / 不垂直 / 非零向量',
    '开区间 / 闭区间 / 端点取等',
    '有界 / 极值点 / 最值',
    '依次成等差 / 等比数列',
  ]),
  implicit6: Object.freeze([
    '分母不为零',
    '对数真数 > 0 且底数 > 0, ≠ 1',
    '二次项系数是否可能为 0',
    '等比数列公比 q ≠ 0 且首项 ≠ 0',
    '联立判别式 Δ > 0 与斜率是否存在',
    '三角/向量共线同向反向与消元范围收缩',
  ]),
});

export const MATH_DIAGNOSIS = Object.freeze({
  fiveGrids: MATH_FIVE_GRIDS,
  knowledgeFaults: MATH_KNOWLEDGE_FAULTS,
  calcFaults: MATH_CALC_FAULTS,
  readingFaults: MATH_READING_FAULTS,
  writingFaults: MATH_WRITING_FAULTS,
  retrievalFaults: MATH_RETRIEVAL_FAULTS,
  expensiveQualifiers: MATH_EXPENSIVE_QUALIFIERS,
  bannedWords: BANNED_FAULT_WORDS,
  hindsightWords: MATH_BANNED_HINDSIGHT_WORDS,
});

const MATH_TOPICS = Object.freeze([
  Object.freeze({
    id: 'm_function_basic',
    name: '函数基本性质',
    leadModels: Object.freeze([
      '函数单调性与极值最值',
      '函数零点与交点个数',
      '函数奇偶性与对称',
      '指数对数幂比较',
      '函数图像变换',
    ]),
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
      '导数零点定理与单调性',
    ]),
  }),
  Object.freeze({
    id: 'm_sequence',
    name: '数列',
    leadModels: Object.freeze([
      '等差等比通项与求和',
      '递推数列构造',
      '数列不等式放缩',
      '数列单调性与最值',
      '数列前n项和分析',
    ]),
  }),
  Object.freeze({
    id: 'm_conic',
    name: '圆锥曲线',
    leadModels: Object.freeze([
      '椭圆联立与弦长',
      '双曲线离心率',
      '抛物线焦点弦',
      '圆锥曲线定点定值',
      '轨迹方程',
    ]),
  }),
  Object.freeze({
    id: 'm_line_circle',
    name: '直线与圆',
    leadModels: Object.freeze(['直线与圆位置关系', '圆的切线与弦', '参数方程与极坐标']),
  }),
  Object.freeze({
    id: 'm_trig_vector',
    name: '三角与向量',
    leadModels: Object.freeze([
      '三角恒等变换',
      '解三角形',
      '正弦型图像与性质',
      '平面向量数量积',
      '向量最值与范围',
    ]),
  }),
  Object.freeze({
    id: 'm_solid',
    name: '立体几何',
    leadModels: Object.freeze(['空间向量建系', '线面平行与垂直', '二面角与距离', '体积与表面积']),
  }),
  Object.freeze({
    id: 'm_probability',
    name: '概率统计与复数',
    leadModels: Object.freeze(['概率与分布列', '统计图表与回归', '复数运算与几何意义']),
  }),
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
  '特殊值排除',
]);

export const MATH_LEAD_MODELS = Object.freeze(MATH_TOPICS.flatMap((topic) => Array.from(topic.leadModels)));

/* -------------------------------------------------------------------------- */
/* 语文：现代文 9 反常（极简纯中文标签，后台编码 R1~R9 不变）+ 9 母题与情感色谱 + 阅读十类错因 A~J */
/*      文言文统一三大体裁（biography / argument / narrative）                 */
/* -------------------------------------------------------------------------- */

/**
 * 九类语言反常封闭词典。
 * - `code` 为后台存储 / JSON 协议编码（R1~R9），始终保留；
 * - `label` / `short` / `name` 统一为极简 4~5 字纯中文标签（不含单字代号与 R1~R9 前缀），
 *   前端界面只展示 `label`，旧存档 `anomalyCode` 仍按 `code` 读写。
 */
export const CHINESE_READING_ANOMALIES = Object.freeze([
  Object.freeze({
    code: 'R1',
    label: '搭配反常',
    short: '搭配反常',
    name: '搭配反常',
    note: '词语搭配打破常规语法或语义边界（跨界动宾、修饰语错位、词性活用）',
    anchor: '盯反常动词、修饰语与对象的越界组合（换常规词后是否立刻变平）',
  }),
  Object.freeze({
    code: 'R2',
    label: '详略反常',
    short: '详略反常',
    name: '详略反常',
    note: '无关大事一笔带过，微末细节反而慢镜细描或骤然留白',
    anchor: '盯篇幅与事件重要性倒挂处：极细特写或关键处突然省略',
  }),
  Object.freeze({
    code: 'R3',
    label: '拟人称谓',
    short: '拟人称谓',
    name: '拟人称谓',
    note: '赋物以人情意志、化人为物象质感，或视觉听觉触觉跨界通感',
    anchor: '盯非人主体的意志动作、人的物化描写及跨感官词',
  }),
  Object.freeze({
    code: 'R4',
    label: '重复反常',
    short: '重复反常',
    name: '重复反常',
    note: '同一词语、句型、意象或动作不避重复地回环出现，形成节奏或执念',
    anchor: '盯「明明可合并却偏要再说一遍」的叠词、复沓与意象回响',
  }),
  Object.freeze({
    code: 'R5',
    label: '句式反常',
    short: '句式反常',
    name: '句式反常',
    note: '长短急缓突变、倒装后置、独词成段，或非常规标点切分呼吸',
    anchor: '盯独词句、超长排句、主谓/定语倒装及破折号/分号/省略号停顿',
  }),
  Object.freeze({
    code: 'R6',
    label: '多余动作',
    short: '多余动作',
    name: '多余动作',
    note: '字面看似多余啰嗦的闲笔或补注，删掉后情绪温度与潜台词明显流失',
    anchor: '盯「拿掉似乎不影响大意、一删味道全无」的闲笔与自我修正',
  }),
  Object.freeze({
    code: 'R7',
    label: '逻辑反常',
    short: '逻辑反常',
    name: '逻辑反常',
    note: '表层自相矛盾、因果错位或反常情理，折射人物深层心理真实',
    anchor: '盯「却/偏偏/反而/竟然」背后的表层悖论与情感张力',
  }),
  Object.freeze({
    code: 'R8',
    label: '用词分量',
    short: '用词分量',
    name: '用词分量',
    note: '极度夸张/微缩、精确到反常的数字，或量词跨界借用',
    anchor: '盯反常量词、精准零头数字与时空尺度的刻意压缩/放大',
  }),
  Object.freeze({
    code: 'R9',
    label: '叙述层反常',
    short: '叙述层反常',
    name: '叙述层反常',
    note: '人称切换、有限视角盲区、时序打乱或客观冷笔与热情感的错位',
    anchor: '盯叙述人称跳变、儿童/旁观者限制视角、插叙倒叙及语调突变',
  }),
]);

/** 现代文 9 大高频母题 */
export const CHINESE_MODERN_THEMES = Object.freeze([
  Object.freeze({ id: 'T1', name: '乡土与故园变迁', coreTension: '旧秩序消逝与精神回望' }),
  Object.freeze({ id: 'T2', name: '亲情与代际隔膜', coreTension: '沉默深爱与难以言说的亏欠' }),
  Object.freeze({ id: 'T3', name: '底层微光与生存尊严', coreTension: '困顿境遇中的体面与善意' }),
  Object.freeze({ id: 'T4', name: '自然物候与生命观照', coreTension: '借外物节律映照人的境遇与时间' }),
  Object.freeze({ id: 'T5', name: '传统技艺与文化记忆', coreTension: '现代效率冲击下的手艺与文脉坚守' }),
  Object.freeze({ id: 'T6', name: '时代洪流中的个体命运', coreTension: '宏大历史与小人物的承受与抉择' }),
  Object.freeze({ id: 'T7', name: '成长觉醒与自我叩问', coreTension: '幻灭、羞愧或顿悟带来的精神成人' }),
  Object.freeze({ id: 'T8', name: '城市异化与精神栖居', coreTension: '拥挤疏离中的孤独与安顿寻找' }),
  Object.freeze({ id: 'T9', name: '战争苦难与历史反思', coreTension: '创伤记忆里的人性底线与和平期盼' }),
]);

/** 现代文精细情感色谱（拒绝「表达了作者的思想感情」式空洞套话） */
export const CHINESE_EMOTION_SPECTRUM = Object.freeze([
  Object.freeze({ axis: '眷恋与失落', shades: Object.freeze(['温润怀念', '物是人非的怅惘', '无力挽回的酸楚', '近乡情怯的克制']) }),
  Object.freeze({ axis: '悲悯与敬重', shades: Object.freeze(['平视的同情', '含泪的敬意', '对卑微尊严的珍视', '不动声色的沉痛']) }),
  Object.freeze({ axis: '自省与愧疚', shades: Object.freeze(['迟到的醒悟', '隐秘的羞耻', '温和的自嘲', '悬而未决的亏欠']) }),
  Object.freeze({ axis: '疏离与讽刺', shades: Object.freeze(['冷静的荒诞感', '藏锋的嘲讽', '麻木背后的苍凉', '格格不入的孤寂']) }),
  Object.freeze({ axis: '豁达与敬畏', shades: Object.freeze(['历经沧桑后的平和', '面对自然的谦卑', '苦中微甜的韧性', '克制的希望']) }),
]);

/** 现代文阅读十类错因 A~J（严格替换原写错的作文毛病） */
export const CHINESE_READING_FAULTS = Object.freeze([
  Object.freeze({ code: 'A', name: '没读懂', desc: '表层文意、人物关系或指代对象理解错误' }),
  Object.freeze({ code: 'B', name: '没看见反常', desc: '扫过语言反常点与细节伏笔，停留在平话表层' }),
  Object.freeze({ code: 'C', name: '方向答反', desc: '情感极性、褒贬态度或因果方向判断颠倒' }),
  Object.freeze({ code: 'D', name: '没读题干', desc: '漏看限定范围、问答维度或隐含指令' }),
  Object.freeze({ code: 'E', name: '格子不全', desc: '漏答得分维度（如只答表层手法漏答深层效果/结构作用）' }),
  Object.freeze({ code: 'F', name: '点不独立', desc: '几个分点车轱辘话重复，本质落在同一个采分点' }),
  Object.freeze({ code: 'G', name: '可见度低', desc: '关键词埋在长句里或表达晦涩，阅卷难以一眼抓到采分点' }),
  Object.freeze({ code: 'H', name: '跑出画线范围', desc: '答局部题却脱离画线句语境泛谈全文，或张冠李戴' }),
  Object.freeze({ code: 'I', name: '字数失控', desc: '写太满挤出格或过度啰嗦导致核心意思被稀释' }),
  Object.freeze({ code: 'J', name: '时间崩盘', desc: '前松后紧导致后半卷仓促草答或留白' }),
]);

/** V2.1 文言文议论文 5 大论证结构（录入台 / 字典 / Prompt / 精读室 / 结构卡片图唯一权威分类） */
export const CLASSICAL_ARGUMENT_STRUCTURES = Object.freeze([
  Object.freeze({
    key: 'total_parallel',
    code: 'total_parallel',
    index: 1,
    name: '总分并列',
    shortLabel: '总分并列',
    label: '总分并列',
    diagramName: '总分并列型',
    desc: '先立总纲，再从 2~3 个独立维度并列分证，最后回扣总纲',
    readingFocus: Object.freeze(['总纲句', '2~3 个独立并列分维度', '回扣总纲收束']),
    roleLabels: Object.freeze(['分论点', '并列论证', '逻辑枢纽']),
    promptFramework: '锁定全篇总纲句，拆出 2~3 个独立并列支撑维度，逐段说明各维度如何独立撑起并回扣总纲；diagram 使用 total_parallel（顶卡总纲 → 并列双/三分支卡 → 底部回扣收束卡）。',
  }),
  Object.freeze({
    key: 'refute_establish',
    code: 'refute_establish',
    index: 2,
    name: '破立结合',
    shortLabel: '破立结合',
    label: '破立结合',
    diagramName: '立靶驳谬（破立结合）',
    desc: '先树谬论靶子并击破，再顺势立起核心真论与正解',
    readingFocus: Object.freeze(['所破靶子（谬论）', '批驳手段与破立拐点', '所立真论（正解）']),
    roleLabels: Object.freeze(['破立要点', '驳论 / 立论', '逻辑枢纽']),
    promptFramework: '明确拆出「所破靶子（世俗谬论/错误前提）」与「所立真论（核心正解）」，点清批驳手段（反证/归谬/对比/假设）与破立拐点词；diagram 使用 refute_establish（顶卡立靶总论 → 分支驳斥/立论双卡 → 过渡假设推演卡 → 底部卒章讽谏卡）。',
  }),
  Object.freeze({
    key: 'contrast',
    code: 'contrast',
    index: 3,
    name: '正反对比',
    shortLabel: '正反对比',
    label: '正反对比',
    diagramName: '正反对比型',
    desc: '以正面立证与反面反证两相对照，凸显是非利弊与因果落差',
    readingFocus: Object.freeze(['正面立证维度', '反面反证维度', '对照后的因果落差']),
    roleLabels: Object.freeze(['对比论点', '正反对照', '逻辑枢纽']),
    promptFramework: '明确拆出「正面立证」与「反面反证」的对照维度、史例或情理反差，点破两相对照所拉出的因果落差；diagram 使用 contrast（顶卡论题总纲 → 左正面立证 vs 右反面反证对照双卡 → 底部因果归结卡）。',
  }),
  Object.freeze({
    key: 'story_to_reason',
    code: 'story_to_reason',
    index: 4,
    name: '借事寓理',
    shortLabel: '借事寓理',
    label: '借事寓理',
    diagramName: '借事寓理型',
    desc: '先叙史事或寓言，再借转折句由事入理、点破核心论点与讽戒',
    readingFocus: Object.freeze(['核心史事 / 寓言段', '由事入理转折句', '核心论点与讽戒']),
    roleLabels: Object.freeze(['史事 / 寓理', '事理映照', '由事入理枢纽']),
    promptFramework: '严格分离「核心史事/寓言叙事段」（绝不可把纯叙事句硬标为论点！）与「由事入理转折句 / 核心论点 / 讽戒落点」，说清前事如何一一映射后理；diagram 使用 story_to_reason（顶卡史事/寓言起兴 → 过渡由事入理转折卡 → 事理映射分枝 → 底部核心论点与讽戒卡）。',
  }),
  Object.freeze({
    key: 'progressive',
    code: 'progressive',
    index: 5,
    name: '层进推因',
    shortLabel: '层进推因',
    label: '层进推因',
    diagramName: '层进推因型',
    desc: '按步剥笋层层推进（现象 → 根因 → 推演 → 对策），环环咬合',
    readingFocus: Object.freeze(['现象切入', '深挖根因', '推演与对策']),
    roleLabels: Object.freeze(['层进要点', '因果推演', '递进咬合枢纽']),
    promptFramework: '按步剥笋拆解每一层如何向前推进一格（现象 → 深层根因 → 危害/趋势推演 → 对策/归结），严禁泛说“层层递进”，必须指明前后层具体的因果咬合机制；diagram 使用 progressive（阶梯递进串联卡组 + 底部归结对策卡）。',
  }),
]);

const CLASSICAL_STRUCTURE_ALIAS_MAP = Object.freeze({
  total_parallel: 'total_parallel',
  总分并列: 'total_parallel',
  总分并列型: 'total_parallel',
  总分: 'total_parallel',
  并列分证: 'total_parallel',
  C1: 'total_parallel',

  refute_establish: 'refute_establish',
  破立结合: 'refute_establish',
  立靶驳谬: 'refute_establish',
  '立靶驳谬（破立结合）': 'refute_establish',
  M1_refute_build: 'refute_establish',
  M6_remonstrate: 'refute_establish',
  C2: 'refute_establish',
  C6: 'refute_establish',

  contrast: 'contrast',
  正反对比: 'contrast',
  正反对比型: 'contrast',
  对比论证: 'contrast',
  M4_contrast: 'contrast',
  C4: 'contrast',

  story_to_reason: 'story_to_reason',
  借事寓理: 'story_to_reason',
  借事寓理型: 'story_to_reason',
  寓言说理: 'story_to_reason',
  史例寓理: 'story_to_reason',
  M2_history_proof: 'story_to_reason',
  M3_event_allegory: 'story_to_reason',
  C3: 'story_to_reason',

  progressive: 'progressive',
  层进推因: 'progressive',
  层进推因型: 'progressive',
  剥笋推因: 'progressive',
  M5_progressive: 'progressive',
  C5: 'progressive',
});

/** 将新旧文言论证结构值归一化为 5 大论证结构枚举键之一；无法识别时返回 ''（宁缺毋滥，绝不乱猜） */
export function normalizeClassicalStructureType(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (CLASSICAL_STRUCTURE_ALIAS_MAP[s]) return CLASSICAL_STRUCTURE_ALIAS_MAP[s];
  for (const st of CLASSICAL_ARGUMENT_STRUCTURES) {
    if (s.includes(st.name) || s.includes(st.key)) return st.key;
  }
  return '';
}

export function getClassicalStructureMeta(raw) {
  const key = normalizeClassicalStructureType(raw);
  return CLASSICAL_ARGUMENT_STRUCTURES.find((s) => s.key === key) || null;
}

/* ============================================================
 * V2.3.1 文言文精读室「封闭标签词典」（全站唯一口径）
 * 供结构分析 Prompt 注入、解析层自动纠偏与精读室渲染共同引用，
 * 彻底杜绝 AI 自造「逻辑词·转折入理」等非标准标签。
 * ============================================================ */

/**
 * 文言文逻辑词 7 类标准集合（全站唯一口径）。
 * `key` 为 6 类身份中的 `logicWord` 细分标签键；
 * `label` 为展示与 Prompt 注入用标准中文标签；
 * `words` 为解析层用于「超长逻辑词裁剪」的标志性短词列表（按词长降序，优先匹配长词）。
 */
export const CLASSICAL_LOGIC_WORDS = Object.freeze([
  Object.freeze({ key: '因果', label: '逻辑词·因果', words: Object.freeze(['是以', '由是', '因此', '是故', '盖', '故']) }),
  Object.freeze({ key: '转折', label: '逻辑词·转折', words: Object.freeze(['虽然', '然而', '然则', '不然', '而', '然', '顾', '独']) }),
  Object.freeze({ key: '递进', label: '逻辑词·递进', words: Object.freeze(['不仅', '甚至', '况', '且', '抑']) }),
  Object.freeze({ key: '假设', label: '逻辑词·假设', words: Object.freeze(['向使', '假令', '假使', '苟', '若', '使', '诚']) }),
  Object.freeze({ key: '对比', label: '逻辑词·对比', words: Object.freeze(['不如', '异乎', '反', '较']) }),
  Object.freeze({ key: '设问', label: '逻辑词·设问', words: Object.freeze(['何也', '或曰', '岂', '孰']) }),
  Object.freeze({ key: '归结', label: '逻辑词·归结', words: Object.freeze(['由此观之', '是故', '故曰']) }),
]);

/**
 * 其余骨架标准标签白名单：
 * - 论点与收束：`总论点`、`分论点`、`归结警示`
 * - 论据：`论据·史例`、`论据·事例`、`论据·引证`
 * - 论证方法：`论证·对比`、`论证·比喻`、`论证·假设`、`论证·道理`、`论证·类比`
 */
export const CLASSICAL_SKELETON_BADGES = Object.freeze([
  Object.freeze({ key: 'thesis', label: '总论点' }),
  Object.freeze({ key: 'subThesis', label: '分论点' }),
  Object.freeze({ key: 'conclusion', label: '归结警示' }),
  Object.freeze({ key: 'evidence-history', label: '论据·史例' }),
  Object.freeze({ key: 'evidence-case', label: '论据·事例' }),
  Object.freeze({ key: 'evidence-quote', label: '论据·引证' }),
  Object.freeze({ key: 'method-contrast', label: '论证·对比' }),
  Object.freeze({ key: 'method-metaphor', label: '论证·比喻' }),
  Object.freeze({ key: 'method-hypothesis', label: '论证·假设' }),
  Object.freeze({ key: 'method-reason', label: '论证·道理' }),
  Object.freeze({ key: 'method-analogy', label: '论证·类比' }),
]);

/** 全部标准标签白名单（逻辑词 7 类 + 骨架 11 类，共 18 项），供 Prompt 注入与解析归并使用。 */
export const CLASSICAL_STANDARD_BADGES = Object.freeze([
  ...CLASSICAL_LOGIC_WORDS.map((l) => l.label),
  ...CLASSICAL_SKELETON_BADGES.map((b) => b.label),
]);

/**
 * 非标准 → 标准标签的归并别名表（解析层兜底用）。
 * 覆盖 AI 偶发的近似标签（如「逻辑词·转折入理」→「逻辑词·转折」、「论据·反覆复请」→「论据·事例」）。
 */
export const CLASSICAL_BADGE_ALIAS_MAP = Object.freeze({
  // 逻辑词归并
  '逻辑词·转折入理': '逻辑词·转折',
  '逻辑词·转折承上': '逻辑词·转折',
  '逻辑词·因果承接': '逻辑词·因果',
  '逻辑词·因果推论': '逻辑词·因果',
  '逻辑词·因果推演': '逻辑词·因果',
  '逻辑词·递进推进': '逻辑词·递进',
  '逻辑词·假设推演': '逻辑词·假设',
  '逻辑词·对比对照': '逻辑词·对比',
  '逻辑词·设问启思': '逻辑词·设问',
  '逻辑词·归结收束': '逻辑词·归结',
  // 论据归并
  '论据·反覆复请': '论据·事例',
  '论据·反复请托': '论据·事例',
  '论据·史例论证': '论据·史例',
  '论据·举例论证': '论据·事例',
  '论据·引用论证': '论据·引证',
  '论据·道理论据': '论据·引证',
  // 论证方法归并
  '论证·对比论证': '论证·对比',
  '论证·正反对比': '论证·对比',
  '论证·比喻论证': '论证·比喻',
  '论证·假设论证': '论证·假设',
  '论证·道理论证': '论证·道理',
  '论证·类比论证': '论证·类比',
  '论证·举例': '论证·道理',
});

/**
 * 将任意标签归一化为标准白名单标签；无法识别时返回空字符串（宁缺毋滥，绝不保留脏标签）。
 * 匹配优先级：精确命中 → 别名表 → 关键词启发式（逻辑词/论据/论证前缀 + 子类）。
 */
export function normalizeClassicalBadge(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (CLASSICAL_STANDARD_BADGES.includes(s)) return s;
  if (CLASSICAL_BADGE_ALIAS_MAP[s]) return CLASSICAL_BADGE_ALIAS_MAP[s];

  // 启发式：逻辑词·X → 取「逻辑词」+ 已知子类
  if (s.startsWith('逻辑词')) {
    const sub = s.replace(/^逻辑词[·：:]?/, '');
    for (const lw of CLASSICAL_LOGIC_WORDS) {
      if (sub.includes(lw.key) || lw.key.includes(sub)) return lw.label;
    }
    return '逻辑词';
  }
  if (s.startsWith('论据')) {
    const sub = s.replace(/^论据[·：:]?/, '');
    if (sub.includes('史') || sub.includes('例') || sub.includes('古')) return '论据·史例';
    if (sub.includes('引') || sub.includes('道') || sub.includes('言')) return '论据·引证';
    return '论据·事例';
  }
  if (s.startsWith('论证')) {
    const sub = s.replace(/^论证[·：:]?/, '');
    if (sub.includes('比') && sub.includes('喻')) return '论证·比喻';
    if (sub.includes('比') && sub.includes('拟')) return '论证·类比';
    if (sub.includes('比') || sub.includes('对')) return '论证·对比';
    if (sub.includes('假')) return '论证·假设';
    if (sub.includes('类')) return '论证·类比';
    return '论证·道理';
  }
  // 裸别名（如旧数据里直接的「史例」「事例」「引证」）
  if (s === '史例' || s === '史例论据' || s === '史实') return '论据·史例';
  if (s === '事例' || s === '举例') return '论据·事例';
  if (s === '引证' || s === '引用') return '论据·引证';
  if (s === '总论点' || s === '分论点' || s === '归结警示') return s;

  return '';
}

/**
 * 从一句（可能超长的）文言原句中提取真正的 1~4 字逻辑标志词。
 * - 将所有 7 类逻辑词的标志词按「词长降序」全局排序后顺序扫描，命中即返回 `{ word, label }`，
 *   确保长词优先（如「故曰」优先于「故」、「向使」优先于「使」、「然而」优先于「而」）；
 * - 若句中不含任何标志词则返回 null（调用方据此降级/丢弃）。
 */
export function extractClassicalLogicWord(sentence) {
  const s = String(sentence ?? '').trim();
  if (!s) return null;
  // 去空白与注释号，避免 OCR 空格干扰匹配
  const clean = s.replace(/[\s\u3000①②③④⑤⑥⑦⑧⑨⑩⑪⑫]/g, '');
  // 收集所有 (word, label) 并按词长降序（长词优先，同长保持词典原顺序）
  const flat = [];
  for (const lw of CLASSICAL_LOGIC_WORDS) {
    for (const w of lw.words) flat.push({ word: w, label: lw.label });
  }
  flat.sort((a, b) => b.word.length - a.word.length);
  for (const it of flat) {
    if (clean.includes(it.word)) return { word: it.word, label: it.label };
  }
  return null;
}

/** 内部体裁辅助表（仅用于向后兼容旧数据/旧测试，精读室与录入台统一使用 5 大论证结构 CLASSICAL_ARGUMENT_STRUCTURES） */
export const CLASSICAL_GENRES = Object.freeze([
  Object.freeze({
    key: 'biography',
    code: 'biography',
    name: '人物传记',
    shortLabel: '人物传记',
    desc: '史传、墓志、列传等：按官途履历 / 事件切块 / 人物品格与史家评价切分',
    readingFocus: Object.freeze(['官职迁谪与时间锚', '典型事件切块', '品格定性与对照人物']),
  }),
  Object.freeze({
    key: 'argument',
    code: 'argument',
    name: '议论奏疏家书',
    shortLabel: '议论奏疏家书',
    desc: '政论、史论、奏议、劝谏书信：按立靶/论点 / 论据推演 / 借古讽今或劝谏落点切分',
    readingFocus: Object.freeze(['中心论点与靶子', '正反对比/例证/喻证链', '讽谏落脚点']),
  }),
  Object.freeze({
    key: 'narrative',
    code: 'narrative',
    name: '记事游说杂记',
    shortLabel: '记事游说杂记',
    desc: '游记、亭台楼阁记、战国游说、笔记杂记：按缘起场景 / 事态转折或交锋 / 寓理抒怀切分',
    readingFocus: Object.freeze(['缘起与场景锚', '波澜转折/游说层进', '事外之理与抒怀']),
  }),
]);

const LEGACY_GENRE_ALIAS_MAP = Object.freeze({
  biography: 'biography',
  人物传记: 'biography',
  传记: 'biography',
  M7_narrative: 'biography',

  argument: 'argument',
  议论奏疏家书: 'argument',
  议论: 'argument',
  奏疏: 'argument',
  家书: 'argument',
  M1_refute_build: 'argument',
  M2_history_proof: 'argument',
  M4_contrast: 'argument',
  M5_progressive: 'argument',
  M6_remonstrate: 'argument',
  C1: 'argument',
  C2: 'argument',
  C3: 'argument',
  C4: 'argument',
  C5: 'argument',
  C6: 'argument',

  narrative: 'narrative',
  记事游说杂记: 'narrative',
  记事: 'narrative',
  游说: 'narrative',
  杂记: 'narrative',
  M3_event_allegory: 'narrative',
});

/** 将新旧文言体裁/母模值统一归一化为三大体裁键之一，无法识别时返回空字符串 ''（不乱猜默认） */
export function normalizeClassicalGenre(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  return LEGACY_GENRE_ALIAS_MAP[s] || '';
}

export function getClassicalGenreMeta(raw) {
  const key = normalizeClassicalGenre(raw);
  return CLASSICAL_GENRES.find((g) => g.key === key) || null;
}

/* -------------------------------------------------------------------------- */
/* 统一导出                                                                    */
/* -------------------------------------------------------------------------- */

export const PHYSICS = Object.freeze({
  key: 'physics',
  label: '物理',
  topics: PHYSICS_TOPICS,
  models: PHYSICS_MODELS,
  modelGroups: PHYSICS_MODEL_GROUPS,
  noModelSubfamilies: NO_MODEL_SUBFAMILIES,
  faults: PHYSICS_FAULTS,
  leadModels: PHYSICS_LEAD_MODELS,
  supportModels: PHYSICS_SUPPORT_MODELS,
});

export const MATH = Object.freeze({
  key: 'math',
  label: '数学',
  topics: MATH_TOPICS,
  leadModels: MATH_LEAD_MODELS,
  supportModels: MATH_SUPPORT_MODELS,
  diagnosis: MATH_DIAGNOSIS,
  fiveGrids: MATH_FIVE_GRIDS,
  calcFaults: MATH_CALC_FAULTS,
});

export const CHINESE = Object.freeze({
  key: 'chinese',
  label: '语文',
  readingLayer: Object.freeze({
    anomalies: CHINESE_READING_ANOMALIES,
    modernThemes: CHINESE_MODERN_THEMES,
    emotionSpectrum: CHINESE_EMOTION_SPECTRUM,
    classicalStructures: CLASSICAL_ARGUMENT_STRUCTURES,
    classicalGenres: CLASSICAL_GENRES,
    // 统一指向 5 大论证结构，彻底淘汰旧版三体裁精读分类
    classicalArchetypes: CLASSICAL_ARGUMENT_STRUCTURES,
  }),
  deliveryLayer: Object.freeze({
    defaultCollapsed: true,
    faults: CHINESE_READING_FAULTS,
  }),
});

export const DICTIONARY = Object.freeze({
  version: DICTIONARY_VERSION,
  scope: DICTIONARY_SCOPE,
  subjects: Object.freeze({ physics: PHYSICS, math: MATH, chinese: CHINESE }),
  pathologies: PATHOLOGIES,
  pathologyCodes: PATHOLOGY_CODES,
  physicsFaults: PHYSICS_FAULTS,
  mathDiagnosis: MATH_DIAGNOSIS,
  bannedFaultWords: BANNED_FAULT_WORDS,
  difficultyScale: DIFFICULTY_SCALE,
  bankOverlayFields: BANK_OVERLAY_FIELDS,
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
  const val = String(value);
  if (field === 'leadModel') {
    return Array.isArray(dict.leadModels) && dict.leadModels.includes(val);
  }
  if (field === 'supportModels' || field === 'supportModel') {
    return Array.isArray(dict.supportModels) && dict.supportModels.includes(val);
  }
  if (field === 'pathology') {
    const allowed = getPathologiesForSubject(subject).map((p) => p.code);
    return allowed.includes(val);
  }
  if (field === 'classicalGenre') {
    return CLASSICAL_GENRES.some((g) => g.key === val);
  }
  if (field === 'classicalStructure' || field === 'structureType') {
    return CLASSICAL_ARGUMENT_STRUCTURES.some((s) => s.key === val);
  }
  return false;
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
    pitfalls: [],
    triggerSignals: [],
    difficulty: null,
    skeleton: null,
    examOrigin: null,
  };
}

/* 词典规模自检：防止后续替换配置时悄悄漏项。 */
if (
  PHYSICS.topics.length !== 8 ||
  PHYSICS.models.length !== 26 ||
  PHYSICS.leadModels.length !== 26 ||
  PHYSICS.supportModels.length !== 15 ||
  PHYSICS.faults.length !== 4
) {
  throw new Error('[taxonomy-dictionary] 物理词典规模应为 8 专题 / 25+1(26) 模型 / 15 配角 / 4 卡点');
}
if (
  MATH.topics.length !== 8 ||
  MATH.leadModels.length !== 36 ||
  MATH.supportModels.length !== 12 ||
  MATH.fiveGrids.length !== 5 ||
  MATH.calcFaults.length !== 10
) {
  throw new Error('[taxonomy-dictionary] 数学词典规模应为 8 专题 / 36 工具 / 12 配角 / 五格归因 / 10 类运算故障');
}
if (
  CHINESE.readingLayer.anomalies.length !== 9 ||
  CHINESE.readingLayer.modernThemes.length !== 9 ||
  CHINESE.readingLayer.classicalStructures.length !== 5 ||
  CHINESE.readingLayer.classicalGenres.length !== 3 ||
  CHINESE.deliveryLayer.faults.length !== 10
) {
  throw new Error('[taxonomy-dictionary] 语文词典规模应为 9 反常 / 9 母题 / 5 文言论证结构 / 10 阅读错因');
}

export default DICTIONARY;
