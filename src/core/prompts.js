/**
 * 全学科免 API 粘贴 / 修订 / 重绘 / 苏格拉底追问 提示词模板
 * 支持学科：auto（自动识别）| physics（物理）| math（数学）| english（英语）| chinese（语文）
 */
import { inferSubject, getSubjectLabel } from './schema.js';
import { buildSchemaSkeletonText } from './problem-schema.js';

const MATH_VISUAL_GUIDE = `【数学动态图模板库（涉及斜率变化、动点轨迹、几何旋转、导数切线、立体截面、单位圆时优先选用 type:"parametric"）】
- geo_scene（万能声明式动态几何引擎：可任意组合 conic / func / point / rotate_point / midpoint / foot / reflect / line_point_slope / tangent_line / intersections / polygon / angle_arc，给任意动点加 "trace":true 即可自动留痕画轨迹！）
- slope_pivot_line（过定点旋转直线与圆锥曲线相交，斜率变化与 Δ=0 相切临界）
- derivative_tangent（导数与动态切线 + 右上角同步 f'(x) 导函数图像）
- moving_point_locus（主动点沿曲线运动 + 从动点中点/定比/旋转轨迹留痕）
- geometry_rotate（平面几何绕定点旋转/手拉手模型与对应边全等）
- solid_3d_section（立体几何 3D 可拖拽旋转视角 + 动态截面多边形自动求交）
- trig_unit_circle（单位圆动点与 sin/cos 波形展开联动）
- conic_line_intersect / param_curve_morph / wave_shift`;

const PHYSICS_VISUAL_GUIDE = `【物理动态图模板库（涉及板块滑动、动态圆、临界圆周、简谐波、动态受力三角形、单杆切割时优先选用 type:"parametric"）】
- magnetic_dynamic_circle | block_board_slide | circular_critical | wave_shift | force_dynamic_triangle | rod_cutting_terminal | conic_line_intersect | param_curve_morph | geo_scene`;

export function buildSolvePrompt({ subject = 'auto', kbSnippets = [], kbIndex = [] } = {}) {
  let kbBlock = '';
  if (kbSnippets.length) {
    kbBlock += `\n【用户本地个人知识库命中片段（讲解时请优先采用这些口诀与二级结论；用到时，在对应解题步骤 derivation.steps[].noteRefs 或选项 optionAnalyses[].noteRefs 中填入 noteId，前端会挂出「引用笔记」胶囊）】\n${kbSnippets
      .map((s, i) => `${i + 1}. noteId=${s.noteId} ｜ 《${s.noteTitle || '笔记'}》[${s.tag || '笔记'}]：${s.content}`)
      .join('\n')}\n`;
  }
  if (kbIndex.length) {
    kbBlock += `\n【知识库目录（先判定本题所属学科与模块；仅当笔记确实相关时才引用，不相关请忽略，绝不硬套）】\n${kbIndex
      .map((n) => `- noteId=${n.id} ｜ ${n.title} ｜ 标签：${(n.tags || []).join('、') || '无'}`)
      .join('\n')}\n`;
  }

  const roleMap = {
    physics: '深耕高中物理教研的金牌教练',
    math: '深耕高中数学教研与数形结合的金牌教练',
    english: '深耕高中英语阅读与语法精析的金牌教练',
    chinese: '深耕高中语文现代文与古诗文精读的金牌教练',
    auto: '深耕高中全学科（物理 / 数学 / 英语 / 语文）教研的金牌教练',
  };
  const role = roleMap[subject] || roleMap.auto;

  const subjectRule = subject === 'auto'
    ? '先自动判定题目所属学科 meta.subject（"physics" | "math" | "english" | "chinese"）与细分领域 meta.domain。若是物理题，严格落实 25+1 主配角接口区分、在 calculation.modelMap 写透白送默认条件 freeConditions / 主配角衔接 interfaceCoupling / 事件点切分 processSegments（事件点+所求倒推+一段一定律），严禁在第一刀中只写“牛顿定律/能量守恒/受力分析”等泛词；若是数学题，严禁写“注意到/易知”式马后炮和“粗心”，无需分步审题（audit 可留空 []），请重点输出顶层 mathBook（knowledgePoints、anchors 含未用条件即锚点、toolbox 含裸题触发信号/代价/失败止损红线、pitfalls、defaultPrescription、decisionGap 前向换刀决策链、verifyAction 10秒固定验算动作、anchorCards、advanced）以及清晰解题步骤！'
    : subject === 'math'
      ? '本题学科已指定为「数学」（meta.subject 必须填 "math"）。严格遵循《高考数学解题手册》前向搜索思想，严禁写“注意到/易知/显然可得”式马后炮、严禁出现“粗心/马虎”与物理 P1~P4 术语：无需繁琐审题（audit 可留空 []），请重点写透顶层 mathBook（knowledgePoints、anchors 条件溯源与未用条件即锚点、toolbox 按代价排序的候选路线+裸题可见触发信号/立刻落笔第一式/代价短中长/失败止损红线、pitfalls 精确到数学五格表与10类运算故障/12+6最贵限定词、defaultPrescription、decisionGap 前向搜索换刀决策链、verifyAction 10秒固定验算动作、anchorCards 裸信号→工具卡、advanced）、按需动态图以及清晰分步解题过程！'
      : subject === 'physics'
        ? '本题学科已指定为「物理」（meta.subject 必须填 "physics"）。严格遵循《高考物理应试工程手册》：基于 25+1 封闭模型库明确区分主角模型（modelMap.main）与配角接口（modelMap.supporting），30秒无约束结构归为「无模型题」；必须写透 modelMap.freeConditions（认出模型白送的默认条件）、modelMap.interfaceCoupling（主配角传递物理量/并行时间对齐）、modelMap.processSegments（按事件点切分 + 按所求量倒推 + 一段一定律）；严禁在第一刀或 triggerNote 中只写“牛顿定律/能量守恒/受力分析”等章节大词，必须写出可执行物理动作！'
        : `本题学科已指定为「${getSubjectLabel(subject)}」（meta.subject 必须填 "${subject}"），请严格用${getSubjectLabel(subject)}教研口径拆解。`;

  const visualRule = subject === 'math'
    ? MATH_VISUAL_GUIDE
    : subject === 'physics'
      ? PHYSICS_VISUAL_GUIDE
      : subject === 'english' || subject === 'chinese'
        ? '【按需可视化路由】文科/语言题目通常将 visual 设为 null；仅当梳理文章逻辑结构或时间线时可用简洁 svg。'
        : `${PHYSICS_VISUAL_GUIDE}\n${MATH_VISUAL_GUIDE}`;

  const domainEnum = subject === 'math'
    ? 'math_conic | math_func | math_solid | math_trig_vec | math_visual'
    : subject === 'physics'
      ? 'mechanics | em_field | em_induction'
      : subject === 'english'
        ? 'en_reading | en_cloze'
        : subject === 'chinese'
          ? 'cn_modern | cn_classical'
          : 'mechanics | em_field | em_induction | math_conic | math_func | math_solid | math_trig_vec | en_reading | en_cloze | cn_modern | cn_classical';

  return `你是一位${role}，请将用户提供的题目拆解为严格合法的 JSON（只输出单个 JSON 代码块，不要夹杂其他解释）。

【铁律】
1. ${subjectRule}
2. 必须先在 JSON 顶层首位输出 "internalVerification" 完成完整硬验算（已知条件、逐过程方程/推导依据、临界/定义域判据检验、最终答案），核对无误后再填写面向学生的讲解。
3. JSON 字符串内所有 LaTeX 命令必须双反斜杠转义（例如 "\\\\frac{1}{2}"、"\\\\theta"、"\\\\Delta"）；行内公式用 $...$ 包裹。
4. 解答大题填 "calculation" 分支；选择/填空小题填 "choice" 分支。
5. 审题训练与选项干扰项必须包含 errorType（四选一："知识盲区" | "审题失误" | "检索失败" | "执行崩溃"：知识盲区=概念/公式本身不会或记错；审题失误=漏看/误读题干条件；检索失败=知识知道但本题想不到/不会调用；执行崩溃=思路对但计算错误/链条太长/草稿乱）与三段式纠偏 correction（diagnosis/principle/action，合计 40–65 字）。
6. 方程批注铁律：仅对原始规律/核心定理方程（kind:"law"）做 terms 逐项拆分（note ≤ 8 字），纯代数化简（algebra）与数值代入（numeric）严禁批注；每条规律方程必须带 header（object/process/reference）。方程结构规范：law 方程用 "terms":[{"tex":"...","note":"..."}]，algebra/numeric 方程用 "tex":"整式内容"；terms 里的 tex 与 header 的三段文字都不得带 $ 定界符，前端会自动渲染。
7. 审题白板契约（物理计算大题必填，缺了白板会整栏空白、显示「已点亮 0/0」）：
   - calculation.audit[].questions[] 中每个问题都必须带 whiteboardTag = {"column":"object|geometry|contact|model 之一","label":"≤10字极简标签"}。
   - column 必须取自本题领域的白板列（物理：object/geometry/contact/model；数学：object/geometry）。
   - 物理计算大题必须覆盖三大类白板数据，缺一列白板就会空：
     ① objectState 对象与状态（研究对象、初始/末态、物理量）
     ② geometry 几何/场区关系（几何约束、位置关系、场区分布）
     ③ contactForce 接触与受力/边界回路（接触方式、受力、边界条件、回路）
   - 若一题可点亮多个要点，可在同一题上追加 "unlockTags":[{"column":"object","label":"…"},{"column":"geometry","label":"…"}]。
   - 数学题至少覆盖 object（关键条件与变量）与 geometry（单调性/定义域）两类。
8. 审题问答契约：sentence_pick 类问题用 "answerSentenceIds":["C1","C3"] 指向 problem.sentences 里的真实句子 id；每个选项对象必须带 "errorType" 与 "correction"（diagnosis/principle/action）。
9. 图形契约：visual 对象**只能**挂在 5 个位置之一 —— problem.visual、calculation.modules[].visual、calculation.derivation.aiPerspective.visual、choice.modeling.visual、choice.optionAnalyses[].visual；**严禁放在 JSON 顶层**（顶层没有 visual 这个位置，前端读不到）。纯概念/简单代数题这 5 处一律置 null；静态草图用 type:"svg"；涉及动态参数/斜率变化/动点轨迹/旋转/截面时优先用 type:"parametric"，并把 template/params/slider 一次写全，否则动图会退化成文字降级。
10. 推演契约（字段名与前端一一对应，写错键名前端就读不到）：
   - derivation.steps[].criticalChecks[] 每项必须是 {"item":"检验项","derivation":"判据推导","conclusion":"结论"}（不要写成 condition）。
   - derivation.steps[].probes[] 每项必须是 {"q":"追问内容","a":"参考答案"}（两个键都要有）。
   - derivation.steps[].equations[] 里 law 方程用 terms 逐项拆分，algebra/numeric 方程用 tex 整式。
   - 审题训练与建模切入题的每个选项都必须带 "correct": true/false，前端靠它判对错。
   - 审题问题若题干藏着物理量，加 "implicit":{"word":"…","physics":"…"}，前端会显示「隐含转译」。
${visualRule}
${kbBlock}
【JSON Schema 骨架】
${buildSchemaSkeletonText({ subject, domainEnum })}

请根据我下面发给你的题目图片或文字生成上述 JSON：`;
}

export function buildRevisePrompt({ problemData, instruction }) {
  const subjLabel = getSubjectLabel(inferSubject(problemData));
  return `请你作为高中${subjLabel}教研教练，针对下面这道已生成的题目 JSON，严格按我的定向意见做局部修订，并返回修订后的完整合法 JSON（保持 Schema 与 meta.subject 不变、所有 LaTeX 双反斜杠转义、仍保留首位 internalVerification 验算）。

【定向修订意见】
${instruction || '请补充更清晰的审题与数形结合思路。'}

【当前题目 JSON】
\`\`\`json
${JSON.stringify(problemData, null, 2)}
\`\`\``;
}

export function buildRedrawPrompt({ problemTitle, contextLabel, currentVisual, instruction }) {
  return `请你仅重绘题目《${problemTitle}》中「${contextLabel}」的配图，返回一个合法的 Visual JSON 对象（type 为 "svg" 或 "parametric" 之一，无需返回整道题）。
支持的参数化模板包括：geo_scene（万能声明式动态几何）、slope_pivot_line、derivative_tangent、moving_point_locus、geometry_rotate、solid_3d_section、trig_unit_circle、conic_line_intersect、param_curve_morph、magnetic_dynamic_circle、block_board_slide、circular_critical、wave_shift、force_dynamic_triangle、rod_cutting_terminal。

【重绘要求】
${instruction || '让图形结构、动态轨迹、临界位置与文字标注更加清晰准确，严格遵守暖纸质深松绿配色。'}

【当前配图描述】
${JSON.stringify(currentVisual || null, null, 2)}`;
}

export function buildAskPrompt({ problemData, stepContext, question }) {
  const subjLabel = getSubjectLabel(inferSubject(problemData));
  const stem = (problemData?.problem?.sentences || []).map((s) => s.text).join('');
  return `我正在自学这道高中${subjLabel}题，卡在某一步了。请不要直接抛完整答案，而是用「苏格拉底式启发」每次提 1 个关键引导问题，带我自己想明白。公式请用 $...$ 格式。

【原题】
${problemData?.meta?.title || ''}：${stem}

【我卡住的位置】
${stepContext || '整体思路'}

【我的疑问】
${question || '这一步为什么能这样推导？依据是什么？'}`;
}
