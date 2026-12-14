/**
 * 「认知自测本 / 我该记的点」（参考图分组清单版 · 暖纸质深松绿美学）
 * - 自动从题库/错题中提取「方法要点」「定义与公式」「题型结论与思想」三大分类
 * - 支持按分类 + 按知识点专题（topic）+ 「仅看错题来源」多维筛选
 * - 列表默认隐藏答案，右侧显示「点击显示」，点击即可局部展开（含 KaTeX 公式 + 知识点溯源胶囊）
 * - 支持全选、单组全选、单条勾选，一键打印所选（A4 问答对照速记版 / 隐藏答案默写版）
 */
import { h, clear } from '../../core/dom.js';
import { preserveScroll } from '../../core/scroll-guard.js';
import { db } from '../../core/db.js';
import { bus } from '../../core/bus.js';
import { renderRichText } from '../../core/tex.js';
import { SUBJECTS, inferSubject, getSubjectLabel } from '../../core/schema.js';
import { CARD_GROUPS, normalizeCardCategory, extractCardsFromProblem } from '../../core/knowledge-extract.js';
import { RED_CATEGORIES, RED_CAT_MAP, deleteClassicalPoint } from '../../core/classical.js';
import { openCardsPrintModal } from '../../core/print-engine.js';
import { excludeReserveDerived } from '../../core/review-enroll.js';
import { buildCognitiveNotebookEntries } from '../../core/train-engine.js';
import { toast } from '../../components/toast.js';
import { openDeleteConfirmModal } from '../../components/modal.js';
import { openQuickCaptureModal } from '../../components/quick-capture-modal.js?v=33';

const NOTEBOOK_SUBJECTS = [
  { key: 'physics', label: '物理', desc: 'A · 概念公式' },
  { key: 'math', label: '数学', desc: 'A · 概念公式' },
  { key: 'chinese', label: '语文', desc: '文言核心考点' },
];

const CHINESE_SECTIONS = ['文言文', '现代文阅读', '写作', '古诗词'];

const CHINESE_CLASSICAL_DIMS = [
  { key: '核心实词', desc: '高频易错实词与语境真义', tone: 'red' },
  { key: '词类活用', desc: '名作动、使动、意动、名作状等活用', tone: 'plum' },
  { key: '特殊句式', desc: '倒装、被动、省略、判断等特殊句式', tone: 'amber' },
  { key: '语法逻辑', desc: '主谓方向与句间逻辑关系辨析', tone: 'amber' },
];

function inferChineseClassicalDim(pt) {
  if (pt.category === 'shici') return '核心实词';
  if (pt.category === 'huoyong') return '词类活用';
  const txt = `${pt.meaning || ''} ${pt.misconception || ''} ${pt.sentence || ''}`;
  if (/句式|倒装|被动|省略|前置|后置|判断/.test(txt)) return '特殊句式';
  return '语法逻辑';
}

function inferHuoyongSubtype(pt) {
  const txt = `${pt.meaning || ''} ${pt.misconception || ''}`;
  if (/意动/.test(txt)) return '意动用法';
  if (/使动/.test(txt)) return '使动用法';
  if (/为动/.test(txt)) return '为动用法';
  if (/名作状|名词作状语/.test(txt)) return '名词作状语';
  if (/名作动|名词作动词/.test(txt)) return '名词作动词';
  if (/形作名|形容词作名词/.test(txt)) return '形容词作名词';
  if (/形作动|形容词作动词/.test(txt)) return '形容词作动词';
  if (/动作名|动词作名词/.test(txt)) return '动词作名词';
  return '其他词类活用';
}

function inferSyntaxSubtype(pt) {
  const txt = `${pt.meaning || ''} ${pt.misconception || ''} ${pt.sentence || ''}`;
  if (/被动/.test(txt)) return '被动句';
  if (/宾语前置|前置/.test(txt)) return '宾语前置句';
  if (/定语后置/.test(txt)) return '定语后置句';
  if (/状语后置|介词结构后置/.test(txt)) return '状语后置句';
  if (/主谓倒装/.test(txt)) return '主谓倒装句';
  if (/倒装/.test(txt)) return '倒装句';
  if (/省略/.test(txt)) return '省略句';
  if (/判断/.test(txt)) return '判断句';
  return '其他特殊句式';
}

function inferChineseSection(prob) {
  const text = `${prob?.data?.meta?.modules?.join(' ') || ''} ${prob?.title || ''}`;
  if (/古诗|诗词|鉴赏/.test(text)) return '古诗词';
  if (/写作|作文/.test(text)) return '写作';
  if (/文言/.test(text)) return '文言文';
  return '现代文阅读';
}

function inferPhysicsSection(prob) {
  const dom = String(prob?.domain || prob?.data?.meta?.domain || '').toLowerCase();
  const mods = Array.isArray(prob?.data?.meta?.modules) ? prob.data.meta.modules.join(' ') : '';
  const text = `${dom} ${mods} ${prob?.title || ''}`;
  if (dom === 'mechanics' || /力学|圆周|动量|板块|万有引力|牛顿|抛体|弹簧|机械/.test(text)) return '力学';
  if (/circuit|electric/.test(dom) || /电路|电学|电容|电阻|电场/.test(text)) return '电学';
  if (dom.startsWith('em_') || /电磁|磁场|感应|洛伦兹|安培/.test(text)) return '电磁学';
  if (/thermo|热学|气体/.test(text)) return '热学';
  if (/optics|光学|折射/.test(text)) return '光学';
  if (/atomic|原子/.test(text)) return '原子物理';
  return prob?.data?.meta?.modules?.[0] || '力学';
}

function inferMathSection(prob) {
  const dom = String(prob?.domain || prob?.data?.meta?.domain || '').toLowerCase();
  const mods = Array.isArray(prob?.data?.meta?.modules) ? prob.data.meta.modules.join(' ') : '';
  const text = `${dom} ${mods} ${prob?.title || ''}`;
  if (dom === 'math_deriv' || /导数|极值|切线/.test(text)) return '导数';
  if (dom === 'math_func' || /函数|不等式|指对幂/.test(text)) return '函数';
  if (dom === 'math_solid' || /立体几何|正方体|三棱锥|空间|截面/.test(text)) return '立体几何';
  if (dom === 'math_analytic' || /解析几何|椭圆|双曲线|抛物线|圆锥曲线|轨迹|直线/.test(text)) return '解析几何';
  if (dom === 'math_trig' || /三角/.test(text)) return '三角函数';
  if (dom === 'math_seq' || /数列/.test(text)) return '数列';
  if (dom === 'math_prob' || /概率|统计|排列|组合/.test(text)) return '概率统计';
  if (dom === 'math_vec' || /向量/.test(text)) return '平面向量';
  return prob?.data?.meta?.modules?.[0] || '数学综合';
}

function inferPhysicsModel(prob) {
  const mother = String(prob?.data?.choice?.modeling?.motherModel || '').trim();
  if (mother) return mother;
  const mods = Array.isArray(prob?.data?.meta?.modules) ? prob.data.meta.modules : [];
  const modelLike = [...mods].reverse().find((m) => /模型|圆|杆|块|轨|带|簧|摆|抛|碰|场|星/.test(m));
  if (modelLike) return modelLike;
  if (mods.length > 1) return mods[mods.length - 1];
  return mods[0] || '物理模型';
}

export async function renderCardsTab(rootEl, { rerender } = {}) {
  let [cards, problems, progresses, classicalPts] = await Promise.all([
    db.getAll('cards'),
    db.getAll('problems'),
    db.getAll('progress'),
    db.getAll('classicalPoints').catch(() => []),
  ]);
  // 【铁律】过期卡片不再物理删除，改为打 superseded 标记，这里过滤掉即可
  cards = cards.filter((c) => !c.superseded);
  // 后台储备题（isReserve: true）及其衍生卡片不进前台认知自测本
  cards = excludeReserveDerived(cards, problems);

  // 自动把旧结构或缺少 topic 的卡片原地归一化，确保所有已存题目都有完整分类与知识点标签
  const probMap = new Map(problems.map((p) => [p.id, p]));
  let needSync = false;
  for (const c of cards) {
    const normCat = normalizeCardCategory(c.category);
    if (c.category !== normCat || !c.topic) {
      needSync = true;
      break;
    }
  }
  if (needSync && problems.length) {
    for (const rec of problems) {
      if (!rec.data) continue;
      const extracted = extractCardsFromProblem(rec.data);
      const oldMap = new Map(cards.filter((x) => x.problemId === rec.id).map((x) => [x.id, x]));
      for (const item of extracted) {
        const old = oldMap.get(item.id);
        await db.put('cards', { ...item, mastered: Boolean(old?.mastered), superseded: false });
      }
    }
    cards = (await db.getAll('cards')).filter((c) => !c.superseded);
    cards = excludeReserveDerived(cards, problems);
  }

  // 与顶栏角标共用 buildCognitiveNotebookEntries 单一真源，严格保证 物理+数学+语文 之和 === 顶栏角标数
  const notebook = buildCognitiveNotebookEntries({ cards, problems, classicalPoints: classicalPts });
  const sciCards = [...notebook.physicsCards, ...notebook.mathCards];

  const classicalCards = notebook.chinesePoints
    .map((pt) => {
      const dim = inferChineseClassicalDim(pt);
      const cat = RED_CAT_MAP[pt.category] || RED_CAT_MAP.shici;
      const subType = dim === '词类活用' ? inferHuoyongSubtype(pt) : dim === '特殊句式' ? inferSyntaxSubtype(pt) : dim === '核心实词' ? '同词相邻' : '语法逻辑';
      const term = String(pt.term || '').trim();
      return {
        id: pt.id,
        isClassical: true,
        isGroupedWord: false,
        rawPts: [pt],
        termSortKey: term,
        problemId: pt.passageId,
        problemTitle: pt.passageTitle || '文言文精读',
        subject: 'chinese',
        category: dim,
        subType,
        classicalTone: cat.tone,
        topic: '文言文',
        passageTitle: pt.passageTitle || '文言文精读',
        q: term ? `「${term}」— ${pt.sentence || term}` : String(pt.sentence || ''),
        a: `**正确**：${pt.meaning || '—'}${pt.misconception ? `\n**易错**：${pt.misconception}` : ''}`,
        mastered: Boolean(pt.mastered),
      };
    })
    .sort(
      (a, b) =>
        a.category.localeCompare(b.category, 'zh-Hans-CN') ||
        a.subType.localeCompare(b.subType, 'zh-Hans-CN') ||
        a.termSortKey.localeCompare(b.termSortKey, 'zh-Hans-CN')
    );

  // 归一化每条理数卡片的 subject、维度(category)、专题板块(topic) 与 物理模型(model)
  cards = [
    ...sciCards.map((c) => {
      const prob = probMap.get(c.problemId);
      const subj = c.subject;
      const topic = !prob
        ? (c.topic || c.leadModel || `${getSubjectLabel(subj)}综合`)
        : subj === 'physics'
          ? inferPhysicsSection(prob)
          : inferMathSection(prob);
      const model = subj === 'physics'
        ? (prob ? inferPhysicsModel(prob) : (c.model || c.leadModel || null))
        : (c.model || c.leadModel || null);
      return {
        ...c,
        subject: subj,
        category: normalizeCardCategory(c.category),
        topic,
        model,
      };
    }),
    ...classicalCards,
  ];

  // 统计哪些题目有历史错题记录（审题踩坑 / 选择做错）
  const wrongProblemIds = new Set();
  for (const prog of progresses) {
    if (Array.isArray(prog.mistakes) && prog.mistakes.length > 0) {
      wrongProblemIds.add(prog.problemId);
    }
    const prob = probMap.get(prog.problemId);
    if (prob?.type !== 'calculation' && prog.revealed && Array.isArray(prog.selected) && prog.selected.length > 0) {
      const ans = new Set(prob?.data?.choice?.answer || []);
      const ok = prog.selected.length === ans.size && prog.selected.every((k) => ans.has(k));
      if (!ok) wrongProblemIds.add(prog.problemId);
    }
  }

  const hashQuery = typeof location !== 'undefined' ? String(location.hash || '').split('?')[1] || '' : '';
  const initFilter = new URLSearchParams(hashQuery).get('filter') || '';

  const state = {
    subject: 'all',
    cat: '全部',
    topic: null,
    model: null,
    onlyWrong: false,
    onlyMastered: initFilter === 'mastered',
    hideMastered: false,
    allOpen: false,
  };
  const openSet = new Set();
  const selectedIds = new Set(cards.map((c) => c.id));

  const subjBar = h('div', { className: 'chip-bar', 'data-testid': 'cards-subject-chips' });
  const catBar = h('div', { className: 'chip-bar chip-bar-sm', 'data-testid': 'cat-chips' });
  const topicBar = h('div', { className: 'chip-bar chip-bar-sm', 'data-testid': 'topic-chips' });
  const modelBar = h('div', { className: 'chip-bar chip-bar-sm', 'data-testid': 'model-chips' });
  const toolbar = h('div', { className: 'kp-toolbar', 'data-testid': 'kp-toolbar' });
  const groupsWrap = h('div', { className: 'kp-groups', 'data-testid': 'cards-grid' });

  function basePool() {
    return cards.filter((c) => {
      if (state.subject !== 'all' && c.subject !== state.subject) return false;
      if (state.onlyWrong && !wrongProblemIds.has(c.problemId)) return false;
      if (state.onlyMastered && !c.mastered) return false;
      if (state.hideMastered && c.mastered) return false;
      return true;
    });
  }

  function matchDim(c, dimKey) {
    if (dimKey === '全部') return true;
    if (Array.isArray(c.dims)) return c.dims.includes(dimKey);
    return c.category === dimKey;
  }

  function matchTopic(c, tp) {
    if (!tp) return true;
    return c.topic === tp;
  }

  function visible() {
    return basePool().filter((c) => {
      if (!matchDim(c, state.cat)) return false;
      if (!matchTopic(c, state.topic)) return false;
      if (state.subject === 'physics' && state.model && c.model !== state.model) return false;
      return true;
    });
  }

  function chip(label, n, on, fn, { disabled = false } = {}) {
    return h(
      'button',
      {
        type: 'button',
        className: `fchip${on ? ' is-on' : ''}`,
        'aria-pressed': String(on),
        disabled,
        onClick: fn,
        'data-chip': label,
      },
      label,
      n !== null ? h('span', { className: 'fchip-n' }, String(n)) : null
    );
  }

  function renderFilters() {
    clear(subjBar);
    const subjItems = h('div', { className: 'chip-items' });
    for (const s of NOTEBOOK_SUBJECTS) {
      const n = cards.filter((c) => c.subject === s.key).length;
      subjItems.appendChild(
        chip(
          s.label,
          n,
          state.subject === s.key,
          () => {
            state.subject = state.subject === s.key ? 'all' : s.key;
            state.topic = null;
            state.model = null;
            state.cat = '全部';
            render();
          },
          { disabled: n === 0 && state.subject !== s.key }
        )
      );
    }
    subjItems.appendChild(
      h('span', { className: 'fchip is-dormant-chip', 'aria-disabled': 'true', title: '英语记忆轨筹备中' }, '英语', h('span', { className: 'fchip-n' }, '筹备中'))
    );
    subjBar.appendChild(h('span', { className: 'chip-label' }, '学科'));
    subjBar.appendChild(subjItems);

    const pool = basePool();
    const isClassicalSelected = state.subject === 'chinese';
    const dimGroups = isClassicalSelected ? CHINESE_CLASSICAL_DIMS : CARD_GROUPS;
    const dimPool = pool.filter(
      (c) => matchTopic(c, state.topic) && (state.subject !== 'physics' || !state.model || c.model === state.model)
    );

    clear(catBar);
    const activeDims = dimGroups
      .map((g) => ({ g, n: dimPool.filter((c) => matchDim(c, g.key)).length }))
      .filter(({ g, n }) => n > 0 || state.cat === g.key);

    if (activeDims.length === 0) {
      catBar.style.display = 'none';
    } else {
      catBar.style.display = '';
      const catItems = h('div', { className: 'chip-items' });
      for (const { g, n } of activeDims) {
        catItems.appendChild(
          chip(g.key, n, state.cat === g.key, () => {
            state.cat = state.cat === g.key ? '全部' : g.key;
            render();
          })
        );
      }
      catBar.appendChild(h('span', { className: 'chip-label' }, '维度'));
      catBar.appendChild(catItems);
    }

    clear(topicBar);
    clear(modelBar);
    if (state.subject === 'all') {
      topicBar.style.display = 'none';
      modelBar.style.display = 'none';
    } else {
      topicBar.style.display = '';
      const topicItems = h('div', { className: 'chip-items' });

      if (state.subject === 'chinese') {
        for (const sec of CHINESE_SECTIONS) {
          const n = pool.filter((c) => c.topic === sec).length;
          topicItems.appendChild(
            chip(sec, n, state.topic === sec, () => {
              state.topic = state.topic === sec ? null : sec;
              state.cat = '全部';
              render();
            }, { disabled: n === 0 && state.topic !== sec })
          );
        }
      } else {
        const catPool = pool.filter((c) => matchDim(c, state.cat));
        const topicCounts = new Map();
        for (const c of catPool) {
          topicCounts.set(c.topic, (topicCounts.get(c.topic) || 0) + 1);
        }
        for (const [tp, cnt] of Array.from(topicCounts.entries()).sort((a, b) => b[1] - a[1])) {
          topicItems.appendChild(
            chip(tp, cnt, state.topic === tp, () => {
              state.topic = state.topic === tp ? null : tp;
              state.model = null;
              render();
            })
          );
        }
      }
      topicBar.appendChild(h('span', { className: 'chip-label' }, '专题'));
      topicBar.appendChild(topicItems);

      if (state.subject === 'physics') {
        modelBar.style.display = '';
        const modelPool = pool.filter((c) => matchDim(c, state.cat) && matchTopic(c, state.topic));
        const modelCounts = new Map();
        for (const c of modelPool) {
          if (c.model) modelCounts.set(c.model, (modelCounts.get(c.model) || 0) + 1);
        }
        const modelItems = h('div', { className: 'chip-items' });
        for (const [md, cnt] of Array.from(modelCounts.entries()).sort((a, b) => b[1] - a[1])) {
          modelItems.appendChild(
            chip(md, cnt, state.model === md, () => {
              state.model = state.model === md ? null : md;
              render();
            })
          );
        }
        modelBar.appendChild(h('span', { className: 'chip-label' }, '模型'));
        modelBar.appendChild(modelItems);
      } else {
        modelBar.style.display = 'none';
      }
    }
  }

  function renderToolbar() {
    clear(toolbar);
    const vis = visible();
    const picked = vis.filter((c) => selectedIds.has(c.id));
    const allChecked = vis.length > 0 && picked.length === vis.length;
    const masteredN = cards.filter((c) => c.mastered).length;

    const selAllCb = h('input', {
      type: 'checkbox',
      checked: allChecked,
      'aria-label': '全选当前知识点',
      onChange: () => {
        if (selAllCb.checked) vis.forEach((c) => selectedIds.add(c.id));
        else vis.forEach((c) => selectedIds.delete(c.id));
        render();
      },
    });

    const toggleAllBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        'data-testid': 'toggle-all',
        onClick: () => {
          state.allOpen = !state.allOpen;
          openSet.clear();
          render();
        },
      },
      state.allOpen ? '一键隐藏全部答案' : '一键显示全部答案'
    );

    const wrongCb = h('input', {
      type: 'checkbox',
      checked: state.onlyWrong,
      'data-testid': 'only-wrong-cb',
      onChange: () => {
        state.onlyWrong = wrongCb.checked;
        if (state.onlyWrong && wrongProblemIds.size === 0) {
          toast('目前暂无踩坑错题记录，已显示全部已做题提炼要点', 'info', 3000);
          state.onlyWrong = false;
          wrongCb.checked = false;
        }
        render();
      },
    });

    const onlyMasteredCb = h('input', {
      type: 'checkbox',
      checked: state.onlyMastered,
      'data-testid': 'only-mastered-cb',
      onChange: () => {
        state.onlyMastered = onlyMasteredCb.checked;
        if (state.onlyMastered) state.hideMastered = false;
        render();
      },
    });

    const masteredCb = h('input', {
      type: 'checkbox',
      checked: state.hideMastered,
      onChange: () => {
        state.hideMastered = masteredCb.checked;
        if (state.hideMastered) state.onlyMastered = false;
        render();
      },
    });

    const printBtn = h(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        disabled: picked.length === 0,
        'data-testid': 'export-cards-pdf',
        onClick: () => openCardsPrintModal(picked),
      },
      `打印所选（${picked.length} 条）`
    );

    toolbar.appendChild(
      h(
        'div',
        { className: 'kp-tb-left' },
        h('label', { className: 'bank-selall' }, selAllCb, h('span', { 'data-testid': 'kp-sel-count' }, `全选（已选 ${picked.length} 条）`)),
        toggleAllBtn,
        h('label', { className: 'switch' }, wrongCb, h('span', { className: 'switch-track', 'aria-hidden': 'true' }), h('span', null, `仅错题 (${wrongProblemIds.size})`)),
        h('label', { className: 'switch' }, onlyMasteredCb, h('span', { className: 'switch-track', 'aria-hidden': 'true' }), h('span', null, `仅已熟记 (${masteredN})`)),
        h('label', { className: 'switch' }, masteredCb, h('span', { className: 'switch-track', 'aria-hidden': 'true' }), h('span', null, '隐藏已熟记'))
      )
    );

    toolbar.appendChild(
      h(
        'div',
        { className: 'kp-tb-right' },
        h('span', { className: 'muted', style: { fontSize: '12.5px' }, 'data-testid': 'cards-stat' }, `共 ${cards.length} 条 · 已熟记 ${masteredN} 条`),
        printBtn
      )
    );
  }

  function renderGroups() {
    clear(groupsWrap);
    const vis = visible();

    if (cards.length === 0) {
      groupsWrap.appendChild(
        h(
          'div',
          { className: 'card empty-card' },
          h('h2', null, '还没有提炼出知识点与公式'),
          h('p', null, '每录入或拆解一道题，系统会自动提炼「方法要点」「定义与公式」「题型结论与思想」归档到这里。'),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary',
              onClick: () => openQuickCaptureModal({ initialMode: 'science', initialTab: 'A' }),
            },
            '+ 极速录入概念闪卡'
          )
        )
      );
      return;
    }

    if (vis.length === 0) {
      groupsWrap.appendChild(
        h(
          'div',
          { className: 'card empty-card' },
          h('h2', null, state.onlyMastered ? '暂无已熟记词卡归档' : '当前筛选下暂无知识点'),
          h('p', null, state.onlyMastered ? '在卡片中点击「标记已熟记」后会自动归档到这里。' : '试试切换「全部」分类或取消筛选条件。'),
          state.onlyMastered
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-outline',
                  onClick: () => {
                    state.onlyMastered = false;
                    render();
                  },
                },
                '查看全部认知自测本'
              )
            : null
        )
      );
      return;
    }

    const groupsToRender = [
      ...CARD_GROUPS.map((g) => ({ ...g, items: vis.filter((c) => !c.isClassical && c.category === g.key) })),
      ...CHINESE_CLASSICAL_DIMS.map((ct) => ({
        key: ct.key,
        desc: ct.desc,
        items: vis.filter((c) => c.isClassical && (state.cat !== '全部' ? ct.key === state.cat : c.category === ct.key)),
      })),
    ];

    for (const grp of groupsToRender) {
      const list = grp.items;
      if (!list.length) continue;

      const allInGroupPicked = list.every((c) => selectedIds.has(c.id));
      const groupSelectBtn = h(
        'button',
        {
          type: 'button',
          className: 'link-btn',
          'data-testid': `select-group-${grp.key}`,
          onClick: () => {
            if (allInGroupPicked) list.forEach((c) => selectedIds.delete(c.id));
            else list.forEach((c) => selectedIds.add(c.id));
            render();
          },
        },
        allInGroupPicked ? '取消本组勾选' : '全选本组'
      );

      const rowsEl = h('div', { className: 'kp-rows' });
      const useSubheads = grp.key === '词类活用' || grp.key === '特殊句式';
      const subCounts = new Map();
      if (useSubheads) {
        for (const item of list) {
          const st = item.subType || grp.key;
          subCounts.set(st, (subCounts.get(st) || 0) + 1);
        }
      }
      let lastSubType = null;

      list.forEach((c, idx) => {
        if (useSubheads && c.subType && c.subType !== lastSubType) {
          lastSubType = c.subType;
          rowsEl.appendChild(
            h('div', { className: 'kp-subhead', 'data-testid': 'kp-subhead' }, `${c.subType}（${subCounts.get(c.subType) || 1}）`)
          );
        }
        const isOpen = state.allOpen || openSet.has(c.id);
        const isChecked = selectedIds.has(c.id);

        const rowCb = h('input', {
          type: 'checkbox',
          checked: isChecked,
          'aria-label': `勾选打印：${c.q}`,
          onChange: () => {
            if (rowCb.checked) selectedIds.add(c.id);
            else selectedIds.delete(c.id);
            renderToolbar();
            rowEl.classList.toggle('is-picked', rowCb.checked);
            // 同步更新本组按钮文字
            const nowAll = list.every((x) => selectedIds.has(x.id));
            groupSelectBtn.textContent = nowAll ? '取消本组勾选' : '全选本组';
          },
        });

        const ansBox = h('div', { className: 'kp-ans-cell' });

        function renderAnswerCell() {
          clear(ansBox);
          const opened = state.allOpen || openSet.has(c.id);
          if (!opened) {
            ansBox.appendChild(
              h(
                'button',
                {
                  type: 'button',
                  className: 'kp-reveal-btn',
                  'data-testid': 'reveal-btn',
                  onClick: () => {
                    openSet.add(c.id);
                    rowEl.classList.add('is-open');
                    renderAnswerCell();
                  },
                },
                '点击显示'
              )
            );
          } else {
            const ansText = h('div', {
              className: 'kp-ans-text',
              title: state.allOpen ? '' : '点击隐藏答案',
              html: renderRichText(c.a),
              onClick: () => {
                if (state.allOpen) return;
                openSet.delete(c.id);
                rowEl.classList.remove('is-open');
                renderAnswerCell();
              },
            });

            const metaBar = h(
              'div',
              { className: 'kp-ans-meta' },
              c.isClassical
                ? h(
                    'a',
                    {
                      href: `#/read/study?id=${encodeURIComponent(c.problemId)}`,
                      className: 'kp-topic-pill',
                      title: `跳转到来源篇目：${c.problemTitle}`,
                    },
                    `${c.topic} ↗`
                  )
                : c.problemId
                  ? h(
                      'a',
                      {
                        href: `#/library/problem/${encodeURIComponent(c.problemId)}`,
                        className: 'kp-topic-pill',
                        title: `跳转到来源原题：${c.problemTitle}`,
                      },
                      `${c.topic} ↗`
                    )
                  : h(
                      'a',
                      {
                        href: `#/library/bank?subject=${encodeURIComponent(c.subject || 'physics')}${c.leadModel ? `&model=${encodeURIComponent(c.leadModel)}` : ''}`,
                        className: 'kp-topic-pill',
                        title: `查看「${c.topic}」对应模型错题库`,
                      },
                      `${c.topic} ↗`
                    ),
              h(
                'button',
                {
                  type: 'button',
                  className: `kp-mini-btn${c.mastered ? ' is-done' : ''}`,
                  'data-testid': 'mastered-btn',
                  onClick: async () => {
                    selfSaving = true;
                    try {
                      c.mastered = !c.mastered;
                      if (c.isClassical && Array.isArray(c.rawPts)) {
                        for (const rp of c.rawPts) {
                          rp.mastered = c.mastered;
                          await db.put('classicalPoints', rp);
                        }
                        bus.emit('db:classical-changed', { action: 'mastered' });
                      } else {
                        await db.put('cards', c);
                      }
                      bus.emit('ledger:changed');
                      render();
                    } finally {
                      selfSaving = false;
                    }
                  },
                },
                c.mastered ? '✓ 已熟记' : '标记已熟记'
              ),
              !state.allOpen
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'kp-mini-btn',
                      onClick: () => {
                        openSet.delete(c.id);
                        rowEl.classList.remove('is-open');
                        renderAnswerCell();
                      },
                    },
                    '隐藏'
                  )
                : null
            );

            ansBox.appendChild(ansText);
            ansBox.appendChild(metaBar);
          }
        }

        const triggerDeleteCard = (e) => {
          e?.preventDefault?.();
          e?.stopPropagation?.();
          const label = String(c.q || c.termSortKey || '该知识点卡').replace(/\$+/g, '').slice(0, 36);
          openDeleteConfirmModal({
            title: '删除这张知识点卡？',
            targetName: label,
            message: '删除后将彻底移出认知自测本、当天快刷与 4 轮记忆复习，并写入同步墓碑（多端同步不会回弹）。',
            onConfirm: async () => {
              selfSaving = true;
              try {
                if (c.isClassical && Array.isArray(c.rawPts)) {
                  for (const rp of c.rawPts) {
                    await deleteClassicalPoint(rp.id, { confirmed: true });
                  }
                } else {
                  await db.deleteCard(c.id, { confirmed: true });
                }
                cards = cards.filter((x) => x.id !== c.id);
                selectedIds.delete(c.id);
                openSet.delete(c.id);
                toast('已删除卡片（已写入同步墓碑防回弹）', 'ok');
                preserveScroll(() => render());
              } finally {
                selfSaving = false;
              }
            },
          });
        };

        const rowEl = h(
          'div',
          {
            className: `kp-row${isOpen ? ' is-open' : ''}${c.mastered ? ' is-mastered' : ''}${isChecked ? ' is-picked' : ''}`,
            dataset: { id: c.id },
            'data-testid': 'cog-card',
          },
          h(
            'div',
            { className: 'kp-q-cell' },
            h('label', { className: 'kp-check' }, rowCb),
            h('span', { className: 'kp-no' }, String(idx + 1)),
            h(
              'div',
              {
                className: 'kp-q-text',
                onClick: () => {
                  if (state.allOpen) return;
                  if (openSet.has(c.id)) openSet.delete(c.id);
                  else openSet.add(c.id);
                  rowEl.classList.toggle('is-open', openSet.has(c.id));
                  renderAnswerCell();
                },
              },
              h('div', { html: renderRichText(c.q) }),
              c.isGroupedWord ? h('span', { className: 'kp-q-inline-tag', 'data-testid': 'cl-grouped-word-pill' }, `同词集中 ${c.rawPts.length} 处`) : null
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'kp-row-del-btn',
                'data-testid': 'card-delete-btn',
                'aria-label': `删除知识点卡 ${String(c.q || '').slice(0, 16)}`,
                title: '删除该条知识点（写入墓碑防回弹）',
                onClick: triggerDeleteCard,
              },
              '删除'
            )
          ),
          ansBox
        );

        renderAnswerCell();
        rowsEl.appendChild(rowEl);
      });

      groupsWrap.appendChild(
        h(
          'section',
          { className: 'card kp-group', 'data-group': grp.key },
          h(
            'div',
            { className: 'kp-group-head' },
            h(
              'div',
              { className: 'kp-group-title-wrap' },
              h('h2', { className: 'kp-group-title' }, `${grp.key}（${list.length}）`),
              h('span', { className: 'kp-group-desc' }, grp.desc)
            ),
            groupSelectBtn
          ),
          h(
            'div',
            { className: 'kp-cols-head', 'aria-hidden': 'true' },
            h('span', null, grp.colQ || '问题'),
            h('span', null, grp.colA || '答案')
          ),
          rowsEl
        )
      );
    }
  }

  function render() {
    renderFilters();
    renderToolbar();
    renderGroups();
  }

  let selfSaving = false;
  let refreshTimer = null;
  let disposed = false;
  const scheduleReload = () => {
    if (disposed || selfSaving || typeof rerender !== 'function') return;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (!disposed) rerender();
    }, 60);
  };

  const offs = [
    bus.on('db:cards-changed', scheduleReload),
    bus.on('db:classical-changed', scheduleReload),
    bus.on('ledger:changed', scheduleReload),
    bus.on('review:changed', scheduleReload),
    bus.on('sync:merged', scheduleReload),
  ];

  const filterPanel = h('div', { className: 'filter-panel' }, subjBar, topicBar, modelBar, catBar);
  rootEl.appendChild(h('div', { className: 'kp-page' }, filterPanel, toolbar, groupsWrap));
  render();
  return () => {
    disposed = true;
    if (refreshTimer) clearTimeout(refreshTimer);
    offs.forEach((off) => off());
  };
}
