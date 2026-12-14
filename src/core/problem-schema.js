/**
 * 题目 JSON 契约（单一事实来源）
 *
 * 背景（任务 6）：
 *   「电子书选中 → 分析录入」走的是 src/views/upload.js → generateProblemViaApi()
 *   → src/core/gemini.js → buildSolvePrompt() → AI 返回 JSON → normalizeProblem() → 精析页。
 *   这条链路上的 System Prompt 以前把 JSON Schema 骨架硬编码在模板字符串里，
 *   字段名与前端真正读取的键名会悄悄漂移：
 *     - 推演页读 criticalChecks[].item / .derivation，Prompt 却写 .condition（少了 .derivation）
 *     - 推演页读 probes[].q / .a，Prompt 只写了 .a
 *     - 推演页读 aiPerspective.visual，Prompt 完全没有 visual 这一项
 *     - 动图组件读 visual.{type,template,params,slider,play,captions,svg,caption,fallbackText}，
 *       而 Prompt 的 Schema 骨架里 **一个 visual 字段都没有**
 *     - 审题选项读 options[].correct，Prompt 没声明
 *     - choice.optionAnalyses / choice.auditGuide 只声明了空数组，元素结构全缺
 *
 * 本模块把 Schema 骨架变成一份**可被机器校验的 JS 对象**：
 *   1. PROBLEM_SCHEMA         —— 契约本体（Prompt 渲染它，测试校验它）
 *   2. FRONTEND_FIELD_CONTRACT —— 前端每个消费点读取的字段路径清单
 *   3. buildSchemaSkeletonText() —— 渲染成给 AI 看的合法 JSON 骨架
 *
 * 铁律：新增前端读取字段时，必须同时
 *   ① 在 PROBLEM_SCHEMA 里声明、② 在 FRONTEND_FIELD_CONTRACT 里登记，
 *   否则 tests/prompt-contract.test.mjs 会失败。
 */

/** 交互动图对象（可出现在 problem.visual / calculation.modules[].visual /
 *  calculation.derivation.aiPerspective.visual / choice.modeling.visual /
 *  choice.optionAnalyses[].visual 五处） */
export const VISUAL_SCHEMA = {
  type: 'svg | parametric | sandbox_html',
  svg: '<svg viewBox="0 0 360 190">...</svg>（type="svg" 时必填）',
  template:
    'geo_scene | slope_pivot_line | derivative_tangent | moving_point_locus | geometry_rotate | solid_3d_section | trig_unit_circle | conic_line_intersect | param_curve_morph | magnetic_dynamic_circle | block_board_slide | circular_critical | wave_shift | force_dynamic_triangle | rod_cutting_terminal（type="parametric" 时必填）',
  params: { expr: '0.25*x^3-1.5*x+0.5', label: '图注标题' },
  slider: {
    label: '参数',
    min: 0,
    max: 10,
    step: 0.1,
    initial: 0,
    unit: '',
    keyframes: [0, 5, 10],
  },
  play: { autoplay: false, duration: 6, loop: true },
  captions: [{ range: [0, 10], text: '随参数切换的解说字幕' }],
  caption: '1行读图要点',
  fallbackText: '图形数据异常时的文字降级描述',
  html: '<html>…</html>（type="sandbox_html" 时必填）',
};

/** 审题白板标签（column 必须是 object | geometry | contact | model 之一） */
export const WHITEBOARD_TAG_SCHEMA = {
  column: 'object | geometry | contact | model',
  label: '≤10字极简标签',
};

/** 三段式纠偏 */
export const CORRECTION_SCHEMA = {
  diagnosis: '错在哪',
  principle: '应遵循的原理',
  action: '下次怎么做',
};

/** 选项对象（审题训练 / 建模切入题共用） */
export const OPTION_SCHEMA = {
  key: 'A',
  text: '选项内容',
  correct: false,
  errorType: '知识盲区 | 审题失误 | 检索失败 | 执行崩溃',
  correction: { ...CORRECTION_SCHEMA },
};

/**
 * 题目 JSON Schema 骨架（契约本体）
 *
 * 注意：这里刻意用「示例值 + 说明文字」的形式而不是 JSON Schema 草案，
 * 因为 AI 读的是"该长什么样"的示例；机器校验只看**键名是否存在**。
 */
export const PROBLEM_SCHEMA = {
  internalVerification: {
    knowns: [],
    processEquations: [],
    criticalChecks: [],
    dimensionCheck: '',
    referenceConsistency: '未附参考答案',
    finalAnswers: [],
  },
  schemaVersion: '1.1',
  meta: {
    id: 'prob-unique-id',
    subject: 'physics | math | english | chinese',
    title: '题目标题',
    type: 'calculation | choice | fill',
    domain: 'mechanics | em_field | em_induction | math_conic | math_func | math_solid | math_trig_vec | en_reading | en_cloze | cn_modern | cn_classical',
    modules: ['专题标签'],
    difficulty: 4,
    source: '自传题目',
  },
  problem: {
    sentences: [{ id: 'C1', text: '语义切句题干...' }],
    subQuestions: [{ id: 'Q1', text: '小问...' }],
    options: [{ key: 'A', text: '选项内容...' }],
    figure: { type: 'svg', svg: '<svg>...</svg>' },
    visual: { ...VISUAL_SCHEMA },
    whiteboard: [{ ...WHITEBOARD_TAG_SCHEMA }],
    readingTraining: [
      {
        step: 'sketch | object | geometry | contact | model',
        questions: [
          {
            id: 'A1',
            kind: 'single | sentence_pick',
            stem: '问题题干',
            quote: '原文摘录',
            implicit: { word: '题干隐含的物理量', physics: '它在本情境下的物理含义' },
            unlockLayers: ['L1'],
            options: [{ ...OPTION_SCHEMA }],
            answerSentenceIds: ['C1'],
            whiteboardTag: { ...WHITEBOARD_TAG_SCHEMA },
            unlockTags: [{ ...WHITEBOARD_TAG_SCHEMA }],
            hint: '可选提示',
            hintLabel: '给我一个提示',
          },
        ],
      },
    ],
    ocrText: '原题完整文字转录（含选项与小问，公式用 $...$）',
  },
  calculation: {
    sketch: {
      viewBox: '0 0 440 220',
      baseSvg: '',
      layers: [{ id: 'L1', kind: 'shape | mark', label: '图层名', svg: '<g>...</g>' }],
    },
    audit: [
      {
        step: 'sketch | object | geometry | contact | model',
        questions: [
          {
            id: 'A1',
            kind: 'single | sentence_pick',
            stem: '问题题干',
            quote: '原文摘录',
            implicit: { word: '题干隐含的物理量', physics: '它在本情境下的物理含义' },
            unlockLayers: ['L1'],
            options: [{ ...OPTION_SCHEMA }],
            answerSentenceIds: ['C1'],
            whiteboardTag: { ...WHITEBOARD_TAG_SCHEMA },
            unlockTags: [{ ...WHITEBOARD_TAG_SCHEMA }],
            hint: '可选提示',
            hintLabel: '给我一个提示',
          },
        ],
      },
    ],
    pitfallSummary: [],
    modules: [
      {
        id: 'M1',
        title: '子过程标题',
        excerptSentenceIds: ['C1'],
        featureCard: [{ k: '特征名', v: '特征值' }],
        entryQuestion: {
          stem: '建模切入题题干',
          options: [{ ...OPTION_SCHEMA }],
        },
        conclusion: '本子过程的二级结论',
        visual: { ...VISUAL_SCHEMA },
      },
    ],
    modelMap: {
      main: '主角模型（25+1 封闭词典）',
      supporting: ['配角接口模型'],
      triggerNote: '可执行的第一刀物理动作（禁泛词）',
      freeConditions: ['认出模型白送的默认条件'],
      interfaceCoupling: '主配角接口传递物理量或并行时间对齐说明',
      processSegments: [
        {
          eventTrigger: '事件点类型与题干依据',
          askedTarget: '按本问所求量倒推方程',
          singleLaw: '一段一定律（主控定律与对象）',
        },
      ],
    },
    derivation: {
      steps: [
        {
          title: '步骤标题',
          skeleton: '一句话骨架说明',
          equations: [
            {
              kind: 'law | algebra | numeric',
              header: { object: '作用对象', process: '所含过程', reference: '基准/正方向' },
              terms: [{ tex: '公式项(不带$)', note: '≤8字批注' }],
              tex: 'algebra/numeric 用的整式公式(不带$)',
            },
          ],
          criticalChecks: [{ item: '检验项', derivation: '判据推导', conclusion: '结论' }],
          probes: [{ q: '追问内容', a: '参考答案' }],
          result: '本步结论',
          noteRefs: ['noteId'],
        },
      ],
      aiPerspective: { title: '', points: [], visual: { ...VISUAL_SCHEMA } },
    },
    whiteboard: [{ ...WHITEBOARD_TAG_SCHEMA }],
  },
  choice: {
    multiple: false,
    answer: ['A'],
    blanks: ['填空1', '填空2'],
    scene: '',
    auditGuide: [{ sentenceId: 'C1', quote: '原文摘录', meaning: '考点解读' }],
    modeling: {
      motherModel: '',
      features: [],
      laws: [],
      visual: { ...VISUAL_SCHEMA },
    },
    optionAnalyses: [
      {
        key: 'A',
        title: '该选项的短标题',
        verdict: true,
        derivation: ['逐行推导'],
        errorType: '知识盲区 | 审题失误 | 检索失败 | 执行崩溃',
        correction: { ...CORRECTION_SCHEMA },
        visual: { ...VISUAL_SCHEMA },
        noteRefs: ['noteId'],
      },
    ],
    methodSummary: {
      knowledge: [],
      strategy: [],
      aiPerspective: [],
      triggerCues: ['触发信号'],
      generalMethod: '通用方法',
      pitfalls: ['坑点'],
    },
  },
  mathBook: {
    knowledgePoints: ['知识点/核心公式'],
    anchors: [{ cue: '题干/结论中的原词或数字结构', translation: '数学符号翻译', why: '出题人给这个条件的意图' }],
    toolbox: [
      {
        name: '方法名',
        role: 'primary | compare | trap',
        trigger: '触发信号',
        cost: '极低 | 低 | 中 | 高',
        costNote: '计算量简评',
        failSignal: '失败特征（止损红线）',
      },
    ],
    pitfalls: ['本题坑点 / 二级结论适用边界（选填秒杀 vs 大题须证）'],
    defaultPrescription: '下次看到 xxx 信号，必须先想到 yyy 方法',
    decisionGap: {
      myFirstBlade: '容易先想到的惯性第一刀',
      stuckAt: '卡在哪一步或触发了什么换刀警报',
      rightBlade: '应该换成的具体落笔动作（禁“注意到”）',
      gapAnchor: '差距锚点（未用条件或裸题结构）',
    },
    verifyAction: '10 秒固定验算动作（如代 n=1 / 查取等 / 法向量点乘 / 查 Δ>0）',
    anchorCards: [{ id: 'AC1', signal: '裸题信号（不带章节标题）', tool: '→ 对应工具 + 核心公式 + 止损提醒', topic: '专题名' }],
    advanced: { horizontalLink: '它和以前学过的什么其实是同一件事', variantThink: '变题思考（逆转/一般化/去条件）' },
  },
  mathSummary: {
    knowledgePoints: [],
    triggerCues: ['触发信号'],
    generalMethod: '通用方法',
    pitfalls: [],
  },
  knowledgeRefs: ['noteId'],
  reviewCards: [
    {
      id: 'R1',
      category: '触发信号表 | 方法要点 | 定义与公式 | 题型结论与思想',
      topic: '知识点标签',
      q: '精炼自测问题（1句）',
      a: '核心公式或判断口诀（含 $...$ 公式）',
    },
  ],
};

/**
 * 同构形状复用表
 *
 * 有些结构在骨架里出现多次（visual 挂 5 个点、审题问题结构挂 2 个点），
 * 消费的是同一套字段。这里声明「基准路径 → 复用挂载点」，
 * 契约校验时会把基准路径的条目自动展开到各挂载点，避免重复登记又不会漏检。
 */
export const FIELD_SHAPE_ALIASES = [
  {
    base: 'problem.visual',
    mounts: [
      'calculation.modules[].visual',
      'calculation.derivation.aiPerspective.visual',
      'choice.modeling.visual',
      'choice.optionAnalyses[].visual',
    ],
  },
  {
    base: 'calculation.audit[].questions[]',
    mounts: ['problem.readingTraining[].questions[]'],
  },
];

/**
 * 允许「声明了但没有前端消费点」的字段（白名单，必须写明理由）
 */
export const SCHEMA_ALLOWLIST = {
  schemaVersion: '版本标记：为将来数据迁移预留，当前无渲染消费点',
};

/**
 * 前端字段消费契约：每一条 = 一个「前端真的会去读」的字段路径
 *
 * path 用点号分隔，数组元素用 [] 标记（校验时展开到第一个元素）。
 * consumer 写明读取位置，方便日后回溯。
 */
export const FRONTEND_FIELD_CONTRACT = [
  // ---- 顶层 ----
  { path: 'meta.id', consumer: 'calc/index.js, math/index.js, choice/index.js' },
  { path: 'meta.subject', consumer: 'schema.js inferSubject' },
  { path: 'meta.title', consumer: 'visual-router.js 图形标题 / problem-card.js' },
  { path: 'meta.type', consumer: 'schema.js 分支判断 / math/index.js isCalc' },
  { path: 'meta.domain', consumer: 'schema.js DOMAIN_CONFIG / whiteboard.js / visual-router.js 调色板' },
  { path: 'meta.modules', consumer: 'math/index.js knowledgePoints 兜底 / problem-card.js' },
  { path: 'meta.difficulty', consumer: 'schema.js 归一' },
  { path: 'meta.source', consumer: 'ingest.js 回填题源（AI 不用填，保留占位）' },
  { path: 'internalVerification', consumer: '后台暗校验（不在页面渲染）' },
  { path: 'knowledgeRefs', consumer: 'split-layout.js createNoteRefPills' },
  { path: 'reviewCards', consumer: 'verify-sheet.js / math/index.js anchorCards 兜底 / mistake-remedy.js' },
  { path: 'mathBook', consumer: 'math/index.js resolveMathBook / mistake-remedy.js' },
  { path: 'mathSummary', consumer: 'math/index.js resolveMathBook 兜底源' },

  // ---- problem ----
  { path: 'problem.sentences', consumer: 'problem-card.js / audit.js / derivation 引用句' },
  { path: 'problem.subQuestions', consumer: 'problem-card.js / detail.js' },
  { path: 'problem.options', consumer: 'problem-card.js / detail.js' },
  { path: 'problem.figure', consumer: 'problem-card.js 题图（figure.type==="svg"）' },
  { path: 'problem.visual', consumer: '电子书矢量图挂载位（upload.js / md-books.js / past-papers.js）' },
  { path: 'problem.whiteboard', consumer: 'whiteboard-data.js 主白板数组' },
  { path: 'problem.readingTraining', consumer: 'audit.js 审题训练兜底源' },
  { path: 'problem.ocrText', consumer: 'detail.js OCR 区块' },

  // ---- calculation.audit[] ----
  { path: 'calculation.audit[].step', consumer: 'audit.js 选项卡匹配' },
  { path: 'calculation.audit[].questions[].id', consumer: 'audit.js solvedSet / 白板 qid' },
  { path: 'calculation.audit[].questions[].kind', consumer: 'audit.js sentence_pick 分支' },
  { path: 'calculation.audit[].questions[].stem', consumer: 'audit.js 题干' },
  { path: 'calculation.audit[].questions[].quote', consumer: 'audit.js 原文摘录' },
  { path: 'calculation.audit[].questions[].implicit', consumer: 'audit.js 隐含转译提示（implicit.word / implicit.physics）' },
  { path: 'calculation.audit[].questions[].unlockLayers', consumer: 'audit.js 简图解锁 + sketch.js' },
  { path: 'calculation.audit[].questions[].options[].key', consumer: 'audit.js 选项按钮' },
  { path: 'calculation.audit[].questions[].options[].text', consumer: 'audit.js 选项文字' },
  { path: 'calculation.audit[].questions[].options[].correct', consumer: 'audit.js 判对错 / is-right' },
  { path: 'calculation.audit[].questions[].options[].errorType', consumer: 'audit.js 错因标签' },
  { path: 'calculation.audit[].questions[].options[].correction.diagnosis', consumer: 'audit.js 纠偏卡' },
  { path: 'calculation.audit[].questions[].options[].correction.principle', consumer: 'audit.js 纠偏卡' },
  { path: 'calculation.audit[].questions[].options[].correction.action', consumer: 'audit.js 纠偏卡' },
  { path: 'calculation.audit[].questions[].answerSentenceIds', consumer: 'audit.js 原文命中' },
  { path: 'calculation.audit[].questions[].whiteboardTag.column', consumer: 'whiteboard-data.js 列归一' },
  { path: 'calculation.audit[].questions[].whiteboardTag.label', consumer: 'audit.js 飞入点亮 + 白板槽位' },
  { path: 'calculation.audit[].questions[].unlockTags[].column', consumer: 'whiteboard-data.js 一题多点亮' },
  { path: 'calculation.audit[].questions[].unlockTags[].label', consumer: 'whiteboard-data.js 一题多点亮' },
  { path: 'calculation.audit[].questions[].hint', consumer: 'audit.js 提示' },
  { path: 'calculation.audit[].questions[].hintLabel', consumer: 'audit.js 提示按钮文案' },

  // ---- calculation ----
  { path: 'calculation.sketch.viewBox', consumer: 'sketch.js' },
  { path: 'calculation.sketch.baseSvg', consumer: 'sketch.js' },
  { path: 'calculation.sketch.layers[].id', consumer: 'sketch.js 图层 + unlockLayers 对应' },
  { path: 'calculation.sketch.layers[].kind', consumer: 'sketch.js' },
  { path: 'calculation.sketch.layers[].label', consumer: 'sketch.js' },
  { path: 'calculation.sketch.layers[].svg', consumer: 'sketch.js' },
  { path: 'calculation.pitfallSummary', consumer: 'audit.js 坑点区 / math/index.js pitfalls 兜底' },
  { path: 'calculation.modules[].id', consumer: 'modeling.js 标签页 / solvedModules' },
  { path: 'calculation.modules[].title', consumer: 'modeling.js 标签页标题' },
  { path: 'calculation.modules[].excerptSentenceIds', consumer: 'modeling.js 原文节选' },
  { path: 'calculation.modules[].featureCard[].k', consumer: 'modeling.js 特征卡' },
  { path: 'calculation.modules[].featureCard[].v', consumer: 'modeling.js 特征卡' },
  { path: 'calculation.modules[].entryQuestion.stem', consumer: 'modeling.js 建模切入题' },
  { path: 'calculation.modules[].entryQuestion.options[].key', consumer: 'modeling.js 切入题选项' },
  { path: 'calculation.modules[].entryQuestion.options[].text', consumer: 'modeling.js 切入题选项' },
  { path: 'calculation.modules[].entryQuestion.options[].correct', consumer: 'modeling.js 判对错' },
  { path: 'calculation.modules[].entryQuestion.options[].errorType', consumer: 'modeling.js 错因' },
  { path: 'calculation.modules[].entryQuestion.options[].correction.diagnosis', consumer: 'modeling.js 纠偏' },
  { path: 'calculation.modules[].entryQuestion.options[].correction.principle', consumer: 'modeling.js 纠偏' },
  { path: 'calculation.modules[].entryQuestion.options[].correction.action', consumer: 'modeling.js 纠偏' },
  { path: 'calculation.modules[].conclusion', consumer: 'modeling.js 二级结论' },
  { path: 'calculation.modules[].visual', consumer: 'modeling.js 子过程配图 / math/index.js 动态图解' },
  { path: 'calculation.modelMap.main', consumer: 'modeling.js / mistake-remedy.js / detail.js' },
  { path: 'calculation.modelMap.supporting[]', consumer: 'modeling.js / detail.js 支撑配角模型' },
  { path: 'calculation.modelMap.triggerNote', consumer: 'mistake-remedy.js 默认处方' },
  { path: 'calculation.modelMap.freeConditions[]', consumer: 'detail.js 物理四格01白送条件' },
  { path: 'calculation.modelMap.interfaceCoupling', consumer: 'detail.js 物理四格01主配角接口衔接' },
  { path: 'calculation.modelMap.processSegments[].eventTrigger', consumer: 'detail.js 物理四格02事件点切分' },
  { path: 'calculation.modelMap.processSegments[].askedTarget', consumer: 'detail.js 物理四格02所求倒推' },
  { path: 'calculation.modelMap.processSegments[].singleLaw', consumer: 'detail.js 物理四格02一段一定律' },
  { path: 'calculation.whiteboard', consumer: 'whiteboard-data.js 主白板数组（兼容源）' },

  // ---- calculation.derivation（推演页） ----
  { path: 'calculation.derivation.steps[].title', consumer: 'derivation.js 步骤标题' },
  { path: 'calculation.derivation.steps[].skeleton', consumer: 'derivation.js 骨架说明' },
  { path: 'calculation.derivation.steps[].equations[].kind', consumer: 'equation.js law/algebra/numeric' },
  { path: 'calculation.derivation.steps[].equations[].header.object', consumer: 'equation.js 方程头标' },
  { path: 'calculation.derivation.steps[].equations[].header.process', consumer: 'equation.js 方程头标' },
  { path: 'calculation.derivation.steps[].equations[].header.reference', consumer: 'equation.js 方程头标' },
  { path: 'calculation.derivation.steps[].equations[].terms[].tex', consumer: 'equation.js 逐项批注' },
  { path: 'calculation.derivation.steps[].equations[].terms[].note', consumer: 'equation.js 逐项批注' },
  { path: 'calculation.derivation.steps[].equations[].tex', consumer: 'equation.js 整式公式' },
  { path: 'calculation.derivation.steps[].criticalChecks[].item', consumer: 'derivation.js 临界检验卡「检验项」' },
  { path: 'calculation.derivation.steps[].criticalChecks[].derivation', consumer: 'derivation.js 临界检验卡「判据推导」' },
  { path: 'calculation.derivation.steps[].criticalChecks[].conclusion', consumer: 'derivation.js 临界检验卡「结论」' },
  { path: 'calculation.derivation.steps[].probes[].q', consumer: 'derivation.js 思维追问题干' },
  { path: 'calculation.derivation.steps[].probes[].a', consumer: 'derivation.js 思维追问答案' },
  { path: 'calculation.derivation.steps[].result', consumer: 'derivation.js 本问结论' },
  { path: 'calculation.derivation.steps[].noteRefs', consumer: 'derivation.js 引用笔记胶囊' },
  { path: 'calculation.derivation.aiPerspective.title', consumer: 'derivation.js AI 巧妙视角标题' },
  { path: 'calculation.derivation.aiPerspective.points[]', consumer: 'derivation.js AI 巧妙视角要点' },
  { path: 'calculation.derivation.aiPerspective.visual', consumer: 'derivation.js AI 巧妙视角配图' },

  // ---- choice ----
  { path: 'choice.multiple', consumer: 'choice/index.js 多选判定' },
  { path: 'choice.answer', consumer: 'choice/index.js 标准答案' },
  { path: 'choice.blanks', consumer: 'choice/index.js 填空题标准答案' },
  { path: 'choice.scene', consumer: 'choice/index.js 情境文本' },
  { path: 'choice.auditGuide[].sentenceId', consumer: 'choice/index.js 原文命中' },
  { path: 'choice.auditGuide[].quote', consumer: 'choice/index.js 原文摘录 / math/index.js anchors 兜底' },
  { path: 'choice.auditGuide[].meaning', consumer: 'choice/index.js 考点解读 / math/index.js anchors 兜底' },
  { path: 'choice.modeling.motherModel', consumer: 'choice/index.js 母题模型 / math/index.js toolbox 兜底' },
  { path: 'choice.modeling.features[]', consumer: 'choice/index.js 特征列表' },
  { path: 'choice.modeling.laws[]', consumer: 'choice/index.js 模型骨架 / mistake-remedy.js' },
  { path: 'choice.modeling.visual', consumer: 'choice/index.js 动态图解 / math/index.js 动态图解' },
  { path: 'choice.optionAnalyses[].key', consumer: 'choice/index.js 选项分析映射' },
  { path: 'choice.optionAnalyses[].title', consumer: 'choice/index.js 误选标签' },
  { path: 'choice.optionAnalyses[].verdict', consumer: 'option-card.js 是否正确' },
  { path: 'choice.optionAnalyses[].derivation[]', consumer: 'option-card.js 逐行推导' },
  { path: 'choice.optionAnalyses[].errorType', consumer: 'option-card.js 易错点标签' },
  { path: 'choice.optionAnalyses[].visual', consumer: 'option-card.js 选项配图' },
  { path: 'choice.optionAnalyses[].noteRefs', consumer: 'option-card.js 引用笔记胶囊' },
  { path: 'choice.optionAnalyses[].correction.diagnosis', consumer: 'option-card.js 三段式纠偏' },
  { path: 'choice.optionAnalyses[].correction.principle', consumer: 'option-card.js 三段式纠偏' },
  { path: 'choice.optionAnalyses[].correction.action', consumer: 'option-card.js 三段式纠偏' },
  { path: 'choice.methodSummary.knowledge[]', consumer: 'math/index.js knowledgePoints 兜底' },
  { path: 'choice.methodSummary.strategy[]', consumer: 'choice/index.js 方法小结' },
  { path: 'choice.methodSummary.aiPerspective[]', consumer: 'choice/index.js 方法小结' },
  { path: 'choice.methodSummary.triggerCues[]', consumer: 'math/index.js anchors 兜底' },
  { path: 'choice.methodSummary.generalMethod', consumer: 'math/index.js toolbox 兜底' },
  { path: 'choice.methodSummary.pitfalls[]', consumer: 'math/index.js pitfalls 兜底' },

  // ---- mathBook ----
  { path: 'mathBook.knowledgePoints[]', consumer: 'math/index.js 涉及知识点' },
  { path: 'mathBook.anchors[].cue', consumer: 'math/index.js 扫锚点' },
  { path: 'mathBook.anchors[].translation', consumer: 'math/index.js 扫锚点' },
  { path: 'mathBook.anchors[].why', consumer: 'math/index.js 扫锚点' },
  { path: 'mathBook.toolbox[].name', consumer: 'math/index.js 方法工具箱' },
  { path: 'mathBook.toolbox[].role', consumer: 'math/index.js ROLE_META 分色' },
  { path: 'mathBook.toolbox[].trigger', consumer: 'math/index.js 触发信号' },
  { path: 'mathBook.toolbox[].cost', consumer: 'math/index.js COST_CLS 分色' },
  { path: 'mathBook.toolbox[].costNote', consumer: 'math/index.js 计算量简评' },
  { path: 'mathBook.toolbox[].failSignal', consumer: 'math/index.js 止损红线' },
  { path: 'mathBook.pitfalls[]', consumer: 'math/index.js 坑点' },
  { path: 'mathBook.defaultPrescription', consumer: 'mistake-remedy.js 默认处方' },
  { path: 'mathBook.decisionGap.myFirstBlade', consumer: 'detail.js 数学四格03前向决策链' },
  { path: 'mathBook.decisionGap.stuckAt', consumer: 'detail.js 数学四格03换刀卡点' },
  { path: 'mathBook.decisionGap.rightBlade', consumer: 'detail.js 数学四格03正确换刀' },
  { path: 'mathBook.decisionGap.gapAnchor', consumer: 'detail.js 数学四格03差距锚点' },
  { path: 'mathBook.verifyAction', consumer: 'detail.js 数学四格04十秒验算动作' },
  { path: 'mathBook.anchorCards[].id', consumer: 'math/index.js 锚点复盘卡' },
  { path: 'mathBook.anchorCards[].signal', consumer: 'math/index.js 锚点复盘卡' },
  { path: 'mathBook.anchorCards[].tool', consumer: 'math/index.js 锚点复盘卡' },
  { path: 'mathBook.anchorCards[].topic', consumer: 'math/index.js 锚点复盘卡' },
  { path: 'mathBook.advanced.horizontalLink', consumer: 'math/index.js 进阶' },
  { path: 'mathBook.advanced.variantThink', consumer: 'math/index.js 进阶' },

  // ---- reviewCards ----
  { path: 'reviewCards[].id', consumer: 'verify-sheet.js / math/index.js' },
  { path: 'reviewCards[].category', consumer: 'verify-sheet.js 分类分色' },
  { path: 'reviewCards[].topic', consumer: 'math/index.js anchorCards 兜底' },
  { path: 'reviewCards[].q', consumer: 'verify-sheet.js 自测问题 / mistake-remedy.js' },
  { path: 'reviewCards[].a', consumer: 'verify-sheet.js 答案 / mistake-remedy.js' },

  // ---- visual（动图组件，5 个挂载点共用同一结构） ----
  { path: 'problem.visual.type', consumer: 'visual-router.js 类型分派' },
  { path: 'problem.visual.svg', consumer: 'visual-router.js 静态矢量图' },
  { path: 'problem.visual.template', consumer: 'visual-router.js 参数化模板名' },
  { path: 'problem.visual.params', consumer: 'visual-router.js → 模板 create()' },
  { path: 'problem.visual.slider.label', consumer: 'player.js 滑块标签' },
  { path: 'problem.visual.slider.min', consumer: 'player.js 滑块范围' },
  { path: 'problem.visual.slider.max', consumer: 'player.js 滑块范围' },
  { path: 'problem.visual.slider.step', consumer: 'player.js 步长' },
  { path: 'problem.visual.slider.initial', consumer: 'player.js 初始值' },
  { path: 'problem.visual.slider.unit', consumer: 'player.js 单位' },
  { path: 'problem.visual.slider.keyframes[]', consumer: 'player.js 临界定格按钮' },
  { path: 'problem.visual.play.autoplay', consumer: 'player.js 自动播放' },
  { path: 'problem.visual.play.duration', consumer: 'player.js 时长' },
  { path: 'problem.visual.play.loop', consumer: 'player.js 循环' },
  { path: 'problem.visual.captions[].range', consumer: 'player.js 字幕区间' },
  { path: 'problem.visual.captions[].text', consumer: 'player.js 字幕文字' },
  { path: 'problem.visual.caption', consumer: 'visual-router.js 读图要点' },
  { path: 'problem.visual.fallbackText', consumer: 'visual-router.js 防翻车降级' },
  { path: 'problem.visual.html', consumer: 'visual-router.js 沙箱动图' },
];

/** 校验用：把路径 'a.b[].c' 拆成 ['a','b','c']（数组元素折叠掉） */
export function splitFieldPath(path) {
  return path
    .split('.')
    .map((seg) => seg.replace(/\[\]$/, ''))
    .filter(Boolean);
}

/**
 * 在 schema 对象里按路径查找（数组展开到第一个元素）
 * @returns {boolean} 是否存在
 */
export function hasFieldPath(schema, path) {
  const segs = splitFieldPath(path);
  let cur = schema;
  for (const seg of segs) {
    if (cur === null || typeof cur !== 'object') return false;
    if (Array.isArray(cur)) {
      if (!cur.length) return false;
      cur = cur[0];
      if (cur === null || typeof cur !== 'object' || !(seg in cur)) return false;
      cur = cur[seg];
      continue;
    }
    if (!(seg in cur)) return false;
    cur = cur[seg];
  }
  return true;
}

/**
 * 把契约清单按同构形状展开成「完整路径集合」
 * （例：problem.visual.* 自动展开到 calculation.modules[].visual.* 等挂载点）
 */
export function expandContractPaths(
  contract = FRONTEND_FIELD_CONTRACT,
  aliases = FIELD_SHAPE_ALIASES
) {
  const out = new Set(contract.map((c) => c.path));
  for (const alias of aliases) {
    const baseSegs = splitFieldPath(alias.base);
    for (const mount of alias.mounts) {
      const mountSegs = splitFieldPath(mount);
      for (const p of Array.from(out)) {
        const segs = splitFieldPath(p);
        if (segs.length < baseSegs.length) continue;
        if (!baseSegs.every((s, i) => s === segs[i])) continue;
        const tail = segs.slice(baseSegs.length);
        out.add([...mountSegs, ...tail].join('.'));
      }
    }
  }
  return out;
}

/** a 的分段是否是 b 的前缀（即 a 覆盖 b 所在的整棵子树） */
export function isPathPrefix(prefix, full) {
  const a = splitFieldPath(prefix);
  const b = splitFieldPath(full);
  if (a.length > b.length) return false;
  return a.every((s, i) => s === b[i]);
}

/** 递归收集 schema 里所有叶子路径（用于「声明了但没人读」的孤儿检查） */
export function collectSchemaPaths(schema, prefix = '') {
  const out = [];
  for (const [key, val] of Object.entries(schema)) {
    const p = prefix ? `${prefix}.${key}` : key;
    if (Array.isArray(val)) {
      if (val.length && val[0] && typeof val[0] === 'object' && !Array.isArray(val[0])) {
        out.push(...collectSchemaPaths(val[0], `${p}[]`));
      } else {
        out.push(`${p}[]`);
      }
    } else if (val && typeof val === 'object') {
      out.push(...collectSchemaPaths(val, p));
    } else {
      out.push(p);
    }
  }
  return out;
}

/**
 * 渲染给 AI 看的 JSON Schema 骨架（合法 JSON，可被机器解析）
 * @param {object} opts
 * @param {string} opts.subject  学科（auto 时骨架里写四选一）
 * @param {string} opts.domainEnum 领域枚举
 */
export function buildSchemaSkeletonText({ subject = 'auto', domainEnum = '' } = {}) {
  const clone = structuredClone(PROBLEM_SCHEMA);
  if (subject !== 'auto') clone.meta.subject = subject;
  if (domainEnum) clone.meta.domain = domainEnum;
  return JSON.stringify(clone, null, 2);
}
