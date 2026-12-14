/**
 * 错因病灶诊断 + 决策链回写 + 对症改进处方组件
 * 理论底座：《数学解题大法》—— 知识缺口（概念与公式不会或记错）/ 审题失误 / 检索失败/ 执行失误（细分 4 类计算故障）
 * 支持自动归类 + 手动补记 + 错题本两栏决策回写（我当时的决策链[病历] + 正确触发点[处方]）
 */
import { h, clear } from '../../core/dom.js';
import { ERROR_TYPES, CALC_FAULT_TYPES, normalizeErrorType, inferSubject } from '../../core/schema.js';
import {
  MATH_CALC_FAULTS,
  findBannedFaultWord,
  containsBannedFaultWord,
} from '../../core/taxonomy-dictionary.js';
import { findSimilarPastPapers, buildQueryFromProblem } from '../../core/past-papers.js';
import { renderRichText } from '../../core/tex.js';
import { icon } from '../../components/icons.js';
import { toast } from '../../components/toast.js';

/** 校验错因说明是否含「粗心/马虎/大意/没看清」禁词（供 UI 与单测共用） */
export function validateMistakeFaultText(text) {
  const hit = findBannedFaultWord(text);
  if (hit) {
    return {
      ok: false,
      bannedWord: hit,
      message: `禁用「${hit}」等模糊词：请定位到具体可诊断故障（如掉负号、通分忘乘、漏读条件、缺Δ>0）`,
    };
  }
  return { ok: true, bannedWord: null, message: '' };
}

export const CALC_FAULT_RULES = {
  '掉负号': '【强制规则】每一次移项或去括号，在草稿纸上圈出所有负号；乘除负数时旁注「翻」字。',
  '通分忘乘': '【强制规则】通分后把分子整体加括号再展开，严禁跳步心算分子项。',
  '漏项': '【强制规则】展开括号或求和拆项时先数项数（如 $2\\times3=6$ 项），核对项数后再合并。',
  '指数错': '【强制规则】幂次运算先写清底数与指数运算法则（同底相加、幂的乘方相乘），不混用。',
  '约分错': '【强制规则】先因式分解再约分，严禁跨加减号约分；约分前确认分母不为 0。',
  '根式错': '【强制规则】根号开方先判非负与绝对值，去根号平方时同步补写被开方数 $\\ge 0$。',
  '抄错行': '【强制规则】草稿纸按题号顺序单栏竖排，每换一行回看上一行末项再落笔。',
  '代入错': '【强制规则】代入边界值或点坐标前先把字母表达式抄清，算完回代原方程验算。',
  '平方忘平方': '【强制规则】系数与字母同时平方（如 $(2a)^2=4a^2$），展开 $(a\\pm b)^2$ 必核对交叉项 $2ab$。',
  '下标错位': '【强制规则】数列/向量下标（$n$、$n-1$、$n+1$）单独对齐书写，递推式强制验 $n=1$。',
  // 兼容旧 4 类标签
  '符号错误': '【强制规则】每一次移项都在草稿上把变号的项圈出来；每一次乘以/除以负数，在旁边写一个大大的「翻」字。',
  '通分约分': '【强制规则】分式化简每一步都保留分母，严禁「心算约掉」；去分母前先确认分母符号。',
  '分类讨论漏情况': '【强制规则】看到含参二次项或不确定正负的因式，动笔前先在草稿纸搭出三行框架（如 $a=0 / a>0 / a<0$），先搭骨架再填肉。',
  '代入抄错': '【强制规则】算出最终答案后，强制代回原式验算一次（尤其是解方程、求参数范围），30 秒能救 5 分。',
};

export const ERROR_META = {
  '知识盲区': {
    cls: 't-know',
    brief: '知识缺口：库里没有这个零件（概念/定理/公式不会或记错）',
    title: '知识缺口处方：补全定义与推导',
    steps: [
      '不要急着刷难题，先回教材或笔记把缺失的**原始公式与成立条件**亲手推导一遍（不是抄一遍，是推）。',
      '做完本题后把该公式卡纳入「认知自测本」，遮挡答案默写 1 遍。',
    ],
  },
  '审题失误': {
    cls: 't-read',
    brief: '漏看条件、误读关键字、忽略临界或所求目标',
    title: '审题失误处方：「圈三词」+ 翻译重写',
    steps: [
      '做「Step 0 重写」：用笔圈出**状态限制词**（光滑/缓慢/恰/含端点）、**量词/边界词**（恒成立/存在/不同两点）与**目标词**，并立刻翻译成数学符号。',
      '记住元规则：**出题人不做慈善，每一个条件都是有用的**——卡住时立刻清点哪个条件还没用。',
    ],
  },
  '检索失败': {
    cls: 't-know',
    brief: '检索失败（主要场景）：看答案秒懂，自己想不到/调不出来',
    title: '检索失败处方：建工具箱 + 写锚点复盘卡',
    steps: [
      '不要停在“哦，原来这样”，逼自己逆向追问一句：**答案是看到了题目里哪个词/结构，才在那一秒想到用这把刀的？**',
      '把「裸信号 → 工具 + 止损红线」写进下方决策处方与「触发信号表」，第 2 天用 60 秒裸题只说路线强化检索肌肉。',
    ],
  },
  '执行崩溃': {
    cls: 't-model',
    brief: '执行失误：方向对了，但计算算错 / 思维链条太长 / 草稿乱',
    title: '执行失误处方：草稿工程规范 + 消灭“粗心”',
    steps: [
      '世界上没有“粗心”，只有可定位的故障。草稿纸按题号顺序分区书写、一题一框、关键中间量画圈锁存，不许满纸乱飞。',
      '先字母化简最后代值；遇到长链条先设止损红线（走 5 分钟出现失败特征立刻换工具，绝不死磕）。',
    ],
  },
};

export const PHYS_ERROR_META = {
  '知识盲区': {
    cls: 't-know',
    brief: '缺模型结构或定律成立前提（整道题无从下手）',
    title: '物理卡点 · 缺模型 / 缺定律前提：先补模型白赚条件',
    steps: [
      '不要硬刷同类题，先回到模型卡弄清**“这个模型长什么样 + 认出它白赚哪几条默认条件 + 定律何时失效”**。',
      '记住：没有模型可认时，30 秒内果断死心，回到**三板斧（牛顿 / 动量 / 能量）+ 画 v-t 图**。',
    ],
  },
  '审题失误': {
    cls: 't-read',
    brief: '切不对过程（切少/切多/漏事件点/忘衔接）或读错图',
    title: '物理卡点 · 切不对过程 / 漏事件点 / 读错图',
    steps: [
      '动笔前先做**三遍扫描**：① 圈出时间词/「恰好」与**物理必然事件点**（进出磁场、过原长、共速）切段；② 判是否需画**两条并行过程线**对齐时间；③ 读图先在旁边写下「斜率 = ××，面积 = ××，截距 = ××」。',
      '段间衔接铁律：**第二段的初速度必须直接沿用第一段末速度的同一个字母**，不要另起新符号；去「我的题库」用「专项练动作 → 切过程」专练 5 题。',
    ],
  },
  '检索失败': {
    cls: 't-know',
    brief: '认不出模型（含配角接口）或选错工具（用牛二硬算能量/动量题）',
    title: '物理卡点 · 认不出模型 / 选错工具（按设问倒推）',
    steps: [
      '不要按“题干给了什么条件”选定律，必须**按这一问要求什么量倒推走决策树**：问瞬间加速度→牛二；问速度位移不问时间→动能定理；问时间/多体共速/带电容→动量；问热量/相对位移→能量守恒。',
      '把「题干触发词（如恰好/电荷量/折点/共速）→ 模型与关键一步」记进下方四格卡，去「我的题库 → 专项练动作」专练「找模型 / 选工具」。',
    ],
  },
  '执行崩溃': {
    cls: 't-model',
    brief: '物理全对但算错（正负号搞反、字母分式算错、单位漏换开尔文）',
    title: '物理卡点 · 算错与步骤不规范（消灭“粗心”垃圾桶）',
    steps: [
      '整道题在草稿纸顶端**只定一次正方向**、中途绝不更换；双体/多段题画**两行过程表**（一行一物体，一列一段）逐段累加位移。',
      '纯字母题（如导轨棒四层分母）必须先代数消元算到底再代值；热学题把 `+273` 直接写进状态表，算完压强做 1 秒「托加吊减」自检。',
    ],
  },
};

function buildProblemSpecificTip(errType, problemData) {
  const mb = problemData?.mathBook;
  const ch = problemData?.choice;
  const calc = problemData?.calculation;

  if (errType === '审题失误') {
    if (mb?.anchors?.[0]) {
      const a = mb.anchors[0];
      return `本题锚点翻译示范：圈出「${a.cue}」→ 翻译为 ${a.translation}（${a.why}）。`;
    }
    const guide = ch?.auditGuide?.[0];
    if (guide?.quote) {
      return `本题关键词示范：看到「${guide.quote}」→ 立即转译为：${guide.meaning || guide.translate || ''}`;
    }
    const firstPit = calc?.pitfallSummary?.[0];
    if (firstPit) return `本题易漏条件提醒：${firstPit}`;
  }

  if (errType === '检索失败') {
    if (mb?.defaultPrescription) return `本题参考触发处方：${mb.defaultPrescription}`;
    const mother = ch?.modeling?.motherModel;
    if (mother) return `本题唤醒链路：锁定母题【${mother}】${ch.modeling.laws?.[0] ? ` → 调用 ${ch.modeling.laws[0]}` : ''}`;
    const mods = calc?.modules || [];
    if (mods.length) {
      return `本题思维链路：拆解子过程【${mods.map((m) => m.title || m.name).filter(Boolean).slice(0, 3).join(' → ')}】`;
    }
  }

  if (errType === '执行崩溃') {
    const primaryTool = mb?.toolbox?.find((t) => t.role === 'primary') || mb?.toolbox?.[0];
    if (primaryTool?.failSignal) {
      return `本题止损与防崩盘提醒：${primaryTool.failSignal}`;
    }
    const steps = calc?.derivation?.steps || [];
    if (steps.length) {
      return `本题分段锁存建议：按「${steps.map((s, i) => `第${i + 1}段·${s.title}`).slice(0, 2).join('」→「')}」分段演算，每段算完先核对正负号与边界。`;
    }
  }

  if (errType === '知识盲区') {
    if (mb?.knowledgePoints?.length) return `本题先补核心零件：${mb.knowledgePoints.slice(0, 3).join('；')}`;
    const card = problemData?.reviewCards?.[0];
    if (card) return `本题核心补漏点：${card.q}（记牢：${card.a}）`;
  }

  return '';
}

export function createMistakeRemedySection(
  problemData,
  {
    initialMistakes = [],
    initialDecision = null,
    enableDecisionLog = false,
    onAddMistake = null,
    onRemoveMistake = null,
    onDecisionChange = null,
    title = '错因病灶诊断与改进处方',
  } = {}
) {
  let mistakes = Array.isArray(initialMistakes) ? [...initialMistakes] : [];
  let showAllGuide = false;
  let showCalcSub = mistakes.some((m) => normalizeErrorType(m.errorType) === '执行崩溃');
  const decision = {
    mine: initialDecision?.mine || '',
    prescription: initialDecision?.prescription || '',
  };

  const listWrap = h('div', { className: 'remedy-tags' });
  const calcSubWrap = h('div', { className: 'remedy-subfaults' });
  const cardsWrap = h('div', { className: 'remedy-cards' });
  const noteInput = h('input', {
    type: 'text',
    className: 'input',
    placeholder: '可选：补充一句卡点说明（如：没想到点差法 / 移项变号漏改符号）',
    'aria-label': '手动补记错因说明',
    style: { flex: '1 1 220px', minHeight: '38px', fontSize: '13px' },
  });

  function addManual(type, subFault = '') {
    const customNote = noteInput.value.trim();
    const check = validateMistakeFaultText(customNote || subFault);
    if (!check.ok) {
      toast(check.message, 'err', 3800);
      return;
    }
    const label = subFault
      ? `${subFault}${customNote ? `：${customNote}` : ''}`
      : (customNote || `手动标记 · ${ERROR_META[type]?.brief || type}`);
    const entry = {
      qid: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      errorType: type,
      subFault: subFault || undefined,
      label,
      manual: true,
    };
    mistakes.push(entry);
    noteInput.value = '';
    if (type === '执行崩溃') showCalcSub = true;
    onAddMistake?.(entry);
    render();
  }

  function renderCalcSub() {
    clear(calcSubWrap);
    if (!showCalcSub) {
      calcSubWrap.style.display = 'none';
      return;
    }
    calcSubWrap.style.display = 'flex';
    const activeSubs = new Set(mistakes.map((m) => m.subFault).filter(Boolean));
    const faultList = isPhysics ? CALC_FAULT_TYPES : MATH_CALC_FAULTS;
    calcSubWrap.appendChild(h('span', { className: 'remedy-quick-lbl' }, '运算可诊断故障（严禁写“粗心/马虎/大意/没看清”）：'));
    for (const ft of faultList) {
      const on = activeSubs.has(ft);
      calcSubWrap.appendChild(
        h(
          'button',
          {
            type: 'button',
            className: `fchip remedy-sub-chip${on ? ' is-on' : ''}`,
            'data-calc-fault': ft,
            onClick: () => addManual('执行崩溃', ft),
          },
          `+ ${ft}`
        )
      );
    }
  }

  const isPhysics = inferSubject(problemData) === 'physics';
  const META_MAP = isPhysics ? PHYS_ERROR_META : ERROR_META;

  function render() {
    clear(listWrap);
    clear(cardsWrap);
    renderCalcSub();

    if (mistakes.length === 0) {
      listWrap.appendChild(
        h(
          'span',
          { className: 'muted', style: { fontSize: '13px' } },
          isPhysics
            ? '暂未标记卡点（点击下方 4 类物理卡点归因：认不出模型 / 切不对过程 / 选错工具 / 算错，自动匹配补法）'
            : '暂未标记病灶（点击下方 4 类病灶一键归类，自动匹配对症改进处方）'
        )
      );
    } else {
      mistakes.forEach((m, idx) => {
        const et = normalizeErrorType(m.errorType);
        const cls = META_MAP[et]?.cls || 't-read';
        listWrap.appendChild(
          h(
            'span',
            { className: 'remedy-tag' },
            h('span', { className: `err-type ${cls}` }, et),
            h('span', { className: 'remedy-tag-txt' }, m.label || et),
            onRemoveMistake
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'remedy-tag-x',
                    title: '移除此条错因',
                    'aria-label': '移除此条错因',
                    onClick: () => {
                      const [removed] = mistakes.splice(idx, 1);
                      onRemoveMistake(removed, idx);
                      render();
                    },
                  },
                  '×'
                )
              : null
          )
        );
      });
    }

    const activeTypes = Array.from(new Set(mistakes.map((m) => normalizeErrorType(m.errorType))));
    const activeCalcFaults = Array.from(new Set(mistakes.map((m) => m.subFault).filter((f) => CALC_FAULT_RULES[f])));
    const displayTypes = showAllGuide ? ERROR_TYPES : activeTypes;

    for (const et of displayTypes) {
      const meta = META_MAP[et];
      if (!meta) continue;
      const specTip = buildProblemSpecificTip(et, problemData);
      const isHit = activeTypes.includes(et);
      const extraFaultLis = et === '执行崩溃'
        ? activeCalcFaults.map((f) => h('li', { className: 'remedy-fault-rule', html: renderRichText(`**${f}** — ${CALC_FAULT_RULES[f]}`) }))
        : [];

      cardsWrap.appendChild(
        h(
          'div',
          { className: `remedy-card${isHit ? ' is-hit' : ''}`, 'data-error-type': et },
          h(
            'div',
            { className: 'remedy-card-head' },
            h('span', { className: `err-type ${meta.cls}` }, et),
            h('strong', null, meta.title)
          ),
          h(
            'ol',
            { className: 'remedy-steps' },
            ...meta.steps.map((s) => h('li', { html: renderRichText(s) })),
            ...extraFaultLis,
            specTip ? h('li', { className: 'remedy-spec', html: renderRichText(`**结合本题**：${specTip}`) }) : null
          )
        )
      );
    }
  }

  const toggleAllBtn = h(
    'button',
    {
      type: 'button',
      className: 'link-btn',
      onClick: () => {
        showAllGuide = !showAllGuide;
        toggleAllBtn.textContent = showAllGuide ? '仅看本题命中处方' : '查看全部 4 类病灶药方';
        render();
      },
    },
    '查看全部 4 类病灶药方'
  );

  const quickBar = h(
    'div',
    { className: 'remedy-quick' },
    h('span', { className: 'remedy-quick-lbl' }, '卡点归因：'),
    ...ERROR_TYPES.map((et) =>
      h(
        'button',
        {
          type: 'button',
          className: 'btn btn-outline btn-sm remedy-add-btn',
          'data-add-error': et,
          onClick: () => {
            if (et === '执行崩溃') {
              showCalcSub = true;
            }
            addManual(et);
          },
        },
        et
      )
    ),
    noteInput
  );

  // 错题本决策链回写（病历 + 处方，自动留存本机）
  let decisionBox = null;
  if (enableDecisionLog) {
    const mineTa = h('textarea', {
      className: 'textarea',
      rows: 2,
      value: decision.mine,
      placeholder: isPhysics
        ? '只写卡住的那一步与错误念头（不抄题干、不抄解答）：如「看到折点没问前后差在哪，直接套了整段斜率」'
        : '病历：我最先想到什么方法？在哪一秒卡住或算崩了？',
      'data-testid': 'decision-mine',
    });
    const prescTa = h('textarea', {
      className: 'textarea',
      rows: 2,
      value: decision.prescription,
      placeholder: isPhysics
        ? '写一句换一道题也能用的念头 + 下次见到什么触发词/图特征要想起它（如：「恰好」→ 临界等式；a-F 折点 → 静摩转滑动）'
        : '处方：下次看到什么信号，必须立刻想到什么工具？（这是最值钱的一栏）',
      'data-testid': 'decision-prescription',
    });
    let saveTimer = null;
    let lastWarnedWord = '';
    const scheduleSave = () => {
      const mineCheck = validateMistakeFaultText(mineTa.value);
      const prescCheck = validateMistakeFaultText(prescTa.value);
      const bad = !mineCheck.ok ? mineCheck : (!prescCheck.ok ? prescCheck : null);
      if (bad) {
        if (lastWarnedWord !== bad.bannedWord) {
          lastWarnedWord = bad.bannedWord;
          toast(bad.message, 'err', 3600);
        }
        clearTimeout(saveTimer);
        return;
      }
      lastWarnedWord = '';
      decision.mine = mineTa.value;
      decision.prescription = prescTa.value;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => onDecisionChange?.({ ...decision }), 250);
    };
    mineTa.addEventListener('input', scheduleSave);
    prescTa.addEventListener('input', scheduleSave);

    const refPresc =
      problemData?.mathBook?.defaultPrescription ||
      problemData?.calculation?.modelMap?.triggerNote ||
      (isPhysics && problemData?.choice?.modeling?.motherModel
        ? `下次见到【${problemData.choice.modeling.motherModel}】关键信号 → 立刻调用：${(problemData.choice.modeling.laws || [])[0] || '对应模型骨架'}`
        : '');
    const fillPrescBtn = refPresc
      ? h(
          'button',
          {
            type: 'button',
            className: 'link-btn',
            style: { fontSize: '12.5px', minHeight: '28px' },
            'data-testid': 'fill-prescription-btn',
            onClick: () => {
              prescTa.value = refPresc;
              decision.prescription = refPresc;
              onDecisionChange?.({ ...decision });
              toast('已填入本题参考触发处方，可继续按自己的习惯微调', 'ok', 2600);
            },
          },
          '一键填入参考处方'
        )
      : null;

    decisionBox = h(
      'div',
      { className: 'decision-grid', 'data-testid': 'decision-log' },
      h(
        'div',
        { className: 'decision-col' },
        h('div', { className: 'decision-col-head' }, h('strong', null, isPhysics ? '卡在哪一步 & 当时错念头' : '我当时的决策链（病历）')),
        mineTa
      ),
      h(
        'div',
        { className: 'decision-col is-presc' },
        h('div', { className: 'decision-col-head' }, h('strong', null, isPhysics ? '关键一步 & 下次触发词' : '正确的触发点（处方）'), fillPrescBtn),
        prescTa
      )
    );
  }

  const similarSlot = h('div', { className: 'remedy-similar', 'data-testid': 'remedy-similar' });
  const findSimilarBtn = h(
    'button',
    {
      type: 'button',
      className: 'btn btn-soft btn-sm',
      'data-testid': 'find-similar-pp-btn',
      onClick: async () => {
        findSimilarBtn.disabled = true;
        clear(similarSlot);
        const q = buildQueryFromProblem(problemData);
        const hits = await findSimilarPastPapers({ ...q, limit: 3 });
        findSimilarBtn.disabled = false;
        if (!hits.length) {
          similarSlot.appendChild(h('p', { className: 'muted', style: { fontSize: '13px', marginTop: '8px' } }, '「我的题库」暂未匹配到同模型/同坑点题目，可去「我的题库」导入更多本学科真题或练习题。'));
          return;
        }
        similarSlot.appendChild(
          h(
            'div',
            { className: 'stack', style: { gap: '8px', marginTop: '10px' } },
            ...hits.map(({ paper, reasons }) => {
              const ppPhys = paper.subject === 'physics';
              return h(
                'div',
                { className: 'pp-mini-card' },
                h(
                  'div',
                  { className: 'row-between', style: { gap: '8px', flexWrap: 'wrap' } },
                  h('strong', { style: { fontSize: '13.5px' } }, `${paper.year} ${paper.region} · ${paper.title}`),
                  h(
                    'div',
                    { className: 'row', style: { gap: '4px', flexWrap: 'wrap' } },
                    ...reasons.map((r) => h('span', { className: 'pill pill-pine', style: { height: '22px', fontSize: '11px' }, html: renderRichText(r) }))
                  )
                ),
                h('div', { style: { fontSize: '13.5px', lineHeight: 1.75, marginTop: '4px' }, html: renderRichText(paper.stem) }),
                h(
                  'details',
                  { className: 'fold', style: { marginTop: '4px' } },
                  h('summary', { style: { fontSize: '12.5px' } }, ppPhys ? '先认模型、切过程、选工具，再点击核对 5 模块精析' : '做完了？点击核对思路、坑点与参考答案'),
                  h(
                    'div',
                    { className: 'fold-body stack', style: { gap: '5px', paddingTop: '6px', fontSize: '13px' } },
                    ppPhys && paper.modelRole?.main
                      ? h('div', { html: renderRichText(`**① 模型角色**：主角「${paper.modelRole.main}」${(paper.modelRole.supporting || []).length ? ` ＋ 接口「${paper.modelRole.supporting.join(' / ')}」` : ''}`) })
                      : null,
                    ppPhys && paper.processSplit?.lines
                      ? h('div', { html: renderRichText(`**② 过程切分**：${paper.processSplit.lines}`) })
                      : null,
                    ppPhys && (paper.toolSkeleton || []).length
                      ? h('div', { html: renderRichText(`**③ 工具骨架**：${paper.toolSkeleton.join(' ； ')}`) })
                      : null,
                    (paper.pitfalls || []).length ? h('div', { style: { color: 'var(--clay)' }, html: renderRichText(`**${ppPhys ? '④ 物理陷阱' : '坑点'}**：${paper.pitfalls.join('；')}`) }) : null,
                    !ppPhys && paper.idea ? h('div', { html: renderRichText(`**思路**：${paper.idea}`) }) : null,
                    paper.answer ? h('div', { html: renderRichText(`**${ppPhys ? '⑤ 参考答案' : '答案'}**：${paper.answer}`) }) : null
                  )
                )
              );
            })
          )
        );
      },
    },
    isPhysics ? '从「我的题库」抽同模型 / 同坑点题练一练' : '从「我的题库」抽同类 / 同坑点题练一练'
  );

  const root = h(
    'section',
    { className: 'card card-pad remedy-box', 'data-testid': 'mistake-remedy' },
    h(
      'div',
      { className: 'row-between', style: { marginBottom: '10px', gap: '8px', flexWrap: 'wrap' } },
      h('h3', { className: 'remedy-title' }, h('span', { html: icon('alert'), style: { display: 'inline-flex', color: 'var(--crit-bar)' } }), title),
      toggleAllBtn
    ),
    listWrap,
    quickBar,
    calcSubWrap,
    decisionBox,
    cardsWrap,
    h(
      'div',
      { className: 'row-between', style: { marginTop: '12px', paddingTop: '10px', borderTop: '1px dashed var(--line)', gap: '8px', flexWrap: 'wrap' } },
      findSimilarBtn,
      h('a', { href: '#/library/bank?openKb=1', className: 'link-btn', style: { fontSize: '13px' } }, '前往「历史同类题库」刷题 ↗')
    ),
    similarSlot
  );

  render();

  return {
    el: root,
    sync(nextMistakes) {
      mistakes = Array.isArray(nextMistakes) ? [...nextMistakes] : [];
      showCalcSub = mistakes.some((m) => normalizeErrorType(m.errorType) === '执行崩溃');
      render();
    },
  };
}
