/**
 * V1.6.4 「五步深析工作台」核心纯函数引擎：
 * 1. 从原版可视化资产（src/visual/templates/registry.js）精准匹配或读取当前题目的「交互式物理动图演示」；
 *    - 优先读取题目自带的 `calculation.modules[].visual` / `problem.visual` / `choice.visual` / `mistakeCardExt.customVisual`；
 *    - 物理题未自带图形时，按主角模型/配角/题干关键词精准匹配 6 大原版物理 Canvas 动图模板；
 *    - 数学题或无对应动图的非动画题型返回 `null`，由视图优雅隐藏动图区并保留模型骨架。
 * 2. 还原并适配原版「三轴拆解 · 模型骨架」结构（来自 src/engines/calc/modeling.js & sketch.js），
 *    彻底禁止用单一标签词敷衍造假。
 */
import { normalizeMistakeCard } from './mistake-card.js';
import {
  extractStemText,
  normalizeMasterRichText,
  isPlaceholderTagFiller,
  readFiveStepAnatomy,
} from './master-anatomy.js';

/**
 * 6 大原版物理参数化交互动图模板的精准匹配规则（对应 src/visual/templates/*.js）
 */
export const PHYSICS_VISUAL_PRESETS = Object.freeze([
  {
    key: 'block_board_slide',
    template: 'block_board_slide',
    label: '板块 / 传送带相对滑动过程动图',
    domain: 'mechanics',
    matchRe: /板块|木板|滑块.*木板|相对滑动|传送带|共速|恰好不滑出/,
    buildVisual: () => ({
      type: 'parametric',
      template: 'block_board_slide',
      params: { m: 1, M: 3, mu1: 0.3, mu2: 0, v0: 4, L: 2, g: 10 },
      slider: {
        name: 't',
        label: '滑行时间 t',
        min: 0,
        max: 1.6,
        step: 0.02,
        initial: 0.4,
        unit: ' s',
        keyframes: [0, 0.5, 1.0, 1.5],
      },
      play: { autoplay: false, duration: 5.5, loop: true },
      captions: [
        { range: [0, 0.04], text: '$t=0$：物块滑上木板，相对滑动开始，受滑动摩擦力 $f=\\mu mg$' },
        { range: [0.04, 0.96], text: '相对滑动阶段：物块匀减速、木板匀加速，观察右上角 $v\\text{-}t$ 图三角形面积（相对位移 $\\Delta x$）' },
        { range: [0.96, 1.04], text: '临界共速瞬间：两速度曲线交汇，$v_m = v_M = v_{\\text{共}}$，判断静摩擦是否突变' },
        { range: [1.04, 1.6], text: '共速之后：系统共同运动，验证是否保持相对静止' },
      ],
      caption: '拖动滑块定格在临界共速点，对照右上角 $v\\text{-}t$ 图像面积理解相对位移 $\\Delta x$ 与摩擦生热 $Q=f\\cdot\\Delta x$',
    }),
  },
  {
    key: 'magnetic_dynamic_circle',
    template: 'magnetic_dynamic_circle',
    label: '带电粒子磁场旋转 / 放缩动态圆',
    domain: 'em_field',
    matchRe: /磁场|洛伦兹力|带电粒子|找圆心|放缩圆|旋转圆|磁偏转|匀强磁场|回旋/,
    buildVisual: (haystack) => {
      const isScale = /放缩|不同速率|速度大小变化|半径变化/.test(haystack);
      return {
        type: 'parametric',
        template: 'magnetic_dynamic_circle',
        params: { mode: isScale ? 'scale' : 'rotate', r: 1, Bdir: 'out', charge: 1, fixedTheta: 60 },
        slider: isScale
          ? { name: 'r', label: '轨道半径 r', min: 0.35, max: 1.8, step: 0.05, initial: 1.0, unit: ' R₀', keyframes: [0.5, 1.0, 1.5] }
          : { name: 'theta', label: '入射偏角 θ', min: 15, max: 165, step: 1, initial: 60, unit: '°', keyframes: [30, 90, 150] },
        play: { autoplay: false, duration: 6, loop: true },
        captions: isScale
          ? [
              { range: [0.35, 0.8], text: '小半径轨迹：$R = \\frac{mv}{qB}$ 较小，圆心沿固定直线缩放' },
              { range: [0.8, 1.2], text: '临界相切圆：利用几何直角三角形求边界临界半径 $R_{\\text{临}}$' },
              { range: [1.2, 1.8], text: '大半径轨迹：粒子穿出边界，注意截断圆心角决定运动时间 $t=\\frac{\\theta}{2\\pi}T$' },
            ]
          : [
              { range: [15, 65], text: '小角度入射：圆心在速度顺时针 $90^\\circ$ 方向，圆心角 $\\alpha = 2\\theta$' },
              { range: [65, 115], text: '垂直边界入射（$\\theta=90^\\circ$）：落点最远（弦长等于直径 $2R$），对应最大覆盖边界' },
              { range: [115, 165], text: '大角度入射：与互补角 $180^\\circ-\\theta$ 具有相同落点，但偏转圆心角更大' },
            ],
        caption: '依据左手定则定位圆心轨迹，拖动滑块观察圆弧与边界相切临界条件及圆心角变化',
      };
    },
  },
  {
    key: 'rod_cutting_terminal',
    template: 'rod_cutting_terminal',
    label: '导体棒切割磁感线与收尾速度动图',
    domain: 'em_induction',
    matchRe: /导体棒|金属杆|导轨|切割磁感线|电磁感应|安培力|双杆|收尾速度/,
    buildVisual: () => ({
      type: 'parametric',
      template: 'rod_cutting_terminal',
      params: { B: 1, L: 1, R: 2, m: 0.5, F: 2 },
      slider: {
        name: 't',
        label: '运动时间 t',
        min: 0,
        max: 4.5,
        step: 0.05,
        initial: 0.8,
        unit: ' s',
        keyframes: [0, 1.0, 2.0, 4.5],
      },
      play: { autoplay: false, duration: 6, loop: true },
      captions: [
        { range: [0, 0.25], text: '初始瞬间：$v=0 \\Rightarrow F_{\\text{安}}=0$，加速度取最大值 $a_0 = F/m$' },
        { range: [0.25, 2.5], text: '变加速阶段：随 $v$ 增大，安培力 $F_{\\text{安}}=\\frac{B^2L^2v}{R}$ 增大，加速度 $a$ 逐渐减小' },
        { range: [2.5, 4.5], text: '收尾匀速阶段：$F_{\\text{安}} = F$，加速度归零，达到最大收尾速度 $v_m = \\frac{FR}{B^2L^2}$' },
      ],
      caption: '拖动时间滑块观察安培力增长、加速度衰减与 $v\\text{-}t$ 曲线趋近收尾速度 $v_m$ 的全过程',
    }),
  },
  {
    key: 'circular_critical',
    template: 'circular_critical',
    label: '圆周运动 / 斜面临界交互动图',
    domain: 'mechanics',
    matchRe: /竖直圆|圆周运动|圆弧轨道|最高点|最低点|轻绳.*圆|轻杆.*圆|圆.*轻绳|圆.*轻杆|斜面.*临界|倾角.*滑动/,
    buildVisual: (haystack) => {
      const mode = /轻杆/.test(haystack)
        ? 'rod'
        : /圆弧|轨道/.test(haystack)
          ? 'track'
          : /斜面|倾角/.test(haystack) && !/圆/.test(haystack)
            ? 'incline'
            : 'rope';
      const isIncline = mode === 'incline';
      return {
        type: 'parametric',
        template: 'circular_critical',
        params: isIncline ? { mode: 'incline', mu: 0.58 } : { mode, R: 1, m: 1, g: 10 },
        slider: isIncline
          ? { name: 'deg', label: '斜面倾角 θ', min: 10, max: 55, step: 1, initial: 30, unit: '°', keyframes: [15, 30, 45] }
          : { name: 'v', label: '最高点速率 v', min: 0.5, max: 5.5, step: 0.1, initial: 3.16, unit: ' m/s', keyframes: [2.21, 3.16, 4.59] },
        play: { autoplay: false, duration: 5.5, loop: true },
        captions: isIncline
          ? [
              { range: [10, 29], text: '倾角较小：$\\tan\\theta < \\mu$，物块受静摩擦力保持静止' },
              { range: [29, 32], text: '自锁临界角：$\\tan\\theta = \\mu$，静摩擦力达到最大静摩擦' },
              { range: [32, 55], text: '倾角过大：$\\tan\\theta > \\mu$，物块沿斜面向下加速滑动' },
            ]
          : [
              { range: [0.5, 3.0], text: '低于绳/轨道临界速度 $\\sqrt{gR}$：轻绳松弛脱离，轻杆则提供向上支持力' },
              { range: [3.0, 3.3], text: '临界点 $v_{\\text{临}}=\\sqrt{gR}$：重力恰好完全提供向心力（$T=0$ 或 $N=0$）' },
              { range: [3.3, 5.5], text: '超临界速度：绳/轨道提供指向圆心的拉力或压力 $F+mg=m\\frac{v^2}{R}$' },
            ],
        caption: isIncline
          ? '拖动倾角滑块定位临界自锁角 $\\tan\\theta = \\mu$，观察重力分力与摩擦力突变'
          : '拖动最高点速率滑块，定格临界值 $v=\\sqrt{gR}$ 对比向心力方程受力方向变化',
      };
    },
  },
  {
    key: 'force_dynamic_triangle',
    template: 'force_dynamic_triangle',
    label: '三力动态平衡矢量三角形动图',
    domain: 'mechanics',
    matchRe: /动态平衡|三力平衡|受力三角形|缓慢拉|缓慢移动|共点力平衡|绳.*夹角|拉密/,
    buildVisual: () => ({
      type: 'parametric',
      template: 'force_dynamic_triangle',
      params: { G: 10, fixedDir: 35 },
      slider: {
        name: 'alpha',
        label: '旋转力夹角 α',
        min: 15,
        max: 115,
        step: 1,
        initial: 55,
        unit: '°',
        keyframes: [20, 55, 90],
      },
      play: { autoplay: false, duration: 6, loop: true },
      captions: [
        { range: [15, 50], text: '夹角 $\\alpha$ 增大过程中，外力 $F_2$ 逐渐减小并趋向垂直方向' },
        { range: [50, 60], text: '垂直极小值点：$F_2 \\perp F_1$ 时，点到直线垂线段最短，$F_2$ 取极小值 $G\\sin\\beta$' },
        { range: [60, 115], text: '越过垂直位置后，$F_2$ 随夹角继续增大而重新变大' },
      ],
      caption: '拖动旋转力方向滑块，利用闭合矢量三角形直观看清 $F_2 \\perp F_1$ 极小值临界',
    }),
  },
  {
    key: 'wave_shift',
    template: 'wave_shift',
    label: '简谐波传播与质点振动同侧法动图',
    domain: 'mechanics',
    matchRe: /机械波|简谐波|横波|波长|波速|质点振动|同侧法|波动图像/,
    buildVisual: () => ({
      type: 'parametric',
      template: 'wave_shift',
      params: { A: 1.2, lambda: 4, v: 2, dir: 'right', probeX: 1.5 },
      slider: {
        name: 't',
        label: '传播时间 t',
        min: 0,
        max: 2.0,
        step: 0.04,
        initial: 0.5,
        unit: ' s',
        keyframes: [0, 0.5, 1.0, 2.0],
      },
      play: { autoplay: false, duration: 6, loop: true },
      captions: [
        { range: [0, 0.5], text: '波形沿传播方向平移，标记质点 $P$ 仅在平衡位置上下做简谐振动' },
        { range: [0.5, 1.0], text: '用「同侧法」校验：波传播方向与质点振动方向始终位于波形同侧' },
        { range: [1.0, 2.0], text: '经过一个周期 $T=\\lambda/v$，波形向前推进一个完整波长 $\\lambda$' },
      ],
      caption: '拖动时间滑块观察波形平移与质点上下振动关系，直观掌握同侧法判方向',
    }),
  },
]);

/**
 * 为当前题目解析最匹配的「交互动图演示」配置（无对应动图的数学题或非动画题型返回 null）。
 *
 * @param {object} rec
 * @returns {{ visual: object, source: 'stored' | 'preset', label: string, domain: string } | null}
 */
export function resolveInteractiveVisualForProblem(rec) {
  if (!rec || typeof rec !== 'object') return null;
  const data = rec.data || {};
  const card = normalizeMistakeCard(rec);
  const ext = rec.mistakeCardExt || data.mistakeCardExt || {};

  // 1. 优先使用用户已重绘/自定义的图形
  if (ext.customVisual && typeof ext.customVisual === 'object' && ext.customVisual.type) {
    return {
      visual: ext.customVisual,
      source: 'stored',
      label: '交互动图演示（本题定制）',
      domain: data.meta?.domain || (card.subject === 'math' ? 'math' : 'mechanics'),
    };
  }

  // 2. 读取原版精析数据自带的动态图形（优先 parametric / sandbox_html，其次 svg）
  const mods = Array.isArray(data.calculation?.modules) ? data.calculation.modules : [];
  const dynMod = mods.find((m) => m?.visual && (m.visual.type === 'parametric' || m.visual.type === 'sandbox_html'));
  if (dynMod) {
    return {
      visual: dynMod.visual,
      source: 'stored',
      label: dynMod.title ? `原版交互动图 · ${dynMod.title}` : '原版交互动图演示',
      domain: data.meta?.domain || 'mechanics',
    };
  }
  const topVis = data.problem?.visual || data.choice?.visual || null;
  if (topVis && typeof topVis === 'object' && (topVis.type === 'parametric' || topVis.type === 'sandbox_html' || topVis.type === 'svg')) {
    return {
      visual: topVis,
      source: 'stored',
      label: topVis.type === 'svg' ? '本题矢量结构图' : '原版交互动图演示',
      domain: data.meta?.domain || (card.subject === 'math' ? 'math' : 'mechanics'),
    };
  }
  const svgMod = mods.find((m) => m?.visual && m.visual.type === 'svg');
  if (svgMod) {
    return {
      visual: svgMod.visual,
      source: 'stored',
      label: svgMod.title ? `子过程矢量图 · ${svgMod.title}` : '子过程矢量图',
      domain: data.meta?.domain || 'mechanics',
    };
  }

  // 3. 数学题若无自带图形，自动优雅隐藏动图区（返回 null）
  if (card.subject !== 'physics') {
    return null;
  }

  // 4. 物理题按主角模型优先、再结合配角接口与题干特征精准匹配 6 大原版 Canvas 物理动图模板
  const stem = extractStemText(rec);
  const leadHay = [card.leadModel, ...(card.supportModels || []), card.title].filter(Boolean).join(' ');
  const fullHay = [leadHay, stem, ...(card.triggerSignals || [])].filter(Boolean).join(' ');

  for (const hay of [leadHay, fullHay]) {
    for (const preset of PHYSICS_VISUAL_PRESETS) {
      if (preset.matchRe.test(hay)) {
        return {
          visual: preset.buildVisual(fullHay),
          source: 'preset',
          isGenericSchematic: true,
          schematicBadge: '通用原理示意（参数非本题）',
          label: preset.label,
          domain: data.meta?.domain || preset.domain,
        };
      }
    }
  }

  // 无对应动图的物理题型（如纯光学计算、原子物理等）优雅隐藏动图区
  return null;
}

/**
 * 还原原版「模型骨架」结构（三轴拆解：主角 + 配角接口 + 过程线衔接 + 事件点切分 + 白赚条件 + 核心工具/子过程），
 * 严禁使用单一标签词捏造假数据。
 */
export function buildModelSkeletonData(rec) {
  const data = rec?.data || {};
  const card = normalizeMistakeCard(rec);
  const five = readFiveStepAnatomy(rec);
  const mm = data.calculation?.modelMap && typeof data.calculation.modelMap === 'object' ? data.calculation.modelMap : {};
  const choiceMod = data.choice?.modeling && typeof data.choice.modeling === 'object' ? data.choice.modeling : {};
  const fp = data.fingerprint && typeof data.fingerprint === 'object' ? data.fingerprint : {};
  const modules = Array.isArray(data.calculation?.modules) ? data.calculation.modules : [];

  const cleanStr = (v) => normalizeMasterRichText(String(v || '').trim());
  const cleanRealList = (arr) =>
    [...new Set((Array.isArray(arr) ? arr : []).map(cleanStr).filter((x) => x && !isPlaceholderTagFiller(x, card.leadModel)))];

  const rawLead = cleanStr(mm.main || choiceMod.motherModel || card.leadModel);
  const leadModel = rawLead && rawLead !== '未归类模型' ? rawLead : '';

  const supporting = [...new Set([
    ...(Array.isArray(mm.supporting) ? mm.supporting : []),
    ...(Array.isArray(card.supportModels) ? card.supportModels : []),
  ].map(cleanStr).filter((x) => x && x !== leadModel))];

  // 过程线与量传递衔接
  const coupling = cleanStr(mm.coupling)
    || (modules.length >= 2 ? `共切分为 ${modules.length} 个子过程：${modules.map((m) => m.title).filter(Boolean).join(' → ')}` : '');

  // 事件点 / 阶段切分（优先原版 modelMap.events → modules → 已保存的五步推演链，严禁编造假步骤）
  let events = cleanRealList(mm.events);
  if (!events.length && modules.length) {
    events = modules
      .map((m, idx) => cleanStr(`第 ${idx + 1} 段 · ${m.title || ''}`))
      .filter((x) => x && !isPlaceholderTagFiller(x, leadModel));
  }
  if (!events.length && five.steps.chain.length) {
    events = five.steps.chain.slice(0, 6);
  }

  // 认出模型白赚条件 / 隐含前提
  const freeConditions = cleanRealList([
    ...(Array.isArray(mm.freeConditions) ? mm.freeConditions : []),
    ...(Array.isArray(choiceMod.features) ? choiceMod.features : []),
  ]);

  // 底层调用定律与工具骨架
  const laws = cleanRealList([
    ...(Array.isArray(choiceMod.laws) ? choiceMod.laws : []),
    ...(Array.isArray(fp.tools) ? fp.tools : []),
    ...(five.steps.knowledge || []),
  ]);

  // 破题触发口诀（真实 triggerNote 或 rightChain，拒绝标签词占位）
  const rawNote = cleanStr(mm.triggerNote || card.rightChain || '');
  const triggerNote = rawNote && !isPlaceholderTagFiller(rawNote, leadModel) ? rawNote : '';

  // 子过程拆解摘要（原版 calculation.modules）
  const subModules = modules
    .filter((m) => m && (m.title || m.conclusion || m.featureCard?.length))
    .map((m, idx) => ({
      id: m.id || `sub-${idx + 1}`,
      title: cleanStr(m.title || `子过程 ${idx + 1}`),
      featureCard: Array.isArray(m.featureCard)
        ? m.featureCard.map((row) => ({ k: cleanStr(row.k), v: cleanStr(row.v) })).filter((r) => r.k || r.v)
        : [],
      conclusion: cleanStr(m.conclusion || ''),
    }));

  const hasSketch = Boolean(Array.isArray(data.calculation?.sketch?.layers) && data.calculation.sketch.layers.length > 0);

  return {
    subject: card.subject,
    leadModel,
    supporting,
    coupling,
    events,
    freeConditions,
    laws,
    triggerNote,
    subModules,
    hasSketch,
    hasRichSkeleton: Boolean(coupling || events.length || freeConditions.length || laws.length || triggerNote || subModules.length),
  };
}
