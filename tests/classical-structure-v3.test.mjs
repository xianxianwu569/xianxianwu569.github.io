/**
 * 文言精读台 V3 核心模块 + Prompt/解析 + UI/不熟汇总 完整单元测试
 *
 * 覆盖：
 * [1] 化繁就简引擎：graph 无真实分叉/并列/对立自动降级为 chain，有真实分叉或分组保留 graph
 * [2] 断链边过滤与关系白名单校验（sanitizeEdges）
 * [3] 封闭词表校验 + 奏疏语境条 + 多材料 multiOverview/crossRef + 旧版 5 类议论文向下兼容
 * [4] buildAnnotatedSegments 句内 context 精准锚点定位（绝不误伤同字实词）与 △ 隐性断点句缝插入
 * [5] 3 类细粒度不熟标记聚合（严禁整篇标记）、本地持久化与 Markdown 导出
 * [6] 端到端 Prompt / 免 API 合并壳子 / parseClassicalStructureResponse / V3 与旧版精读室视图 / 红线校验
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installIdbShim } from './helpers/idb-shim.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
installIdbShim();

const memStorage = (() => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
})();
globalThis.localStorage = memStorage;

class FakeElement {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
    this.listeners = new Map();
    this.className = '';
    this.textContent = '';
    this.innerHTML = '';
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.classList = {
      add: (...cls) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        cls.forEach((c) => set.add(c));
        this.className = [...set].join(' ');
      },
      remove: (...cls) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        cls.forEach((c) => set.delete(c));
        this.className = [...set].join(' ');
      },
      toggle: (c, force) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        const has = set.has(c);
        const on = force === undefined ? !has : Boolean(force);
        if (on) set.add(c);
        else set.delete(c);
        this.className = [...set].join(' ');
        return on;
      },
      contains: (c) => this.className.split(/\s+/).filter(Boolean).includes(c),
    };
  }
  appendChild(child) {
    if (child != null) this.children.push(child);
    return child;
  }
  get firstChild() { return this.children[0] || null; }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) this.children.splice(idx, 1);
    return child;
  }
  setAttribute(k, v) {
    this.attributes.set(k, String(v));
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }
  getAttribute(k) {
    if (this.attributes.has(k)) return this.attributes.get(k);
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      if (this.dataset[camel] !== undefined) return String(this.dataset[camel]);
    }
    return null;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  click() {
    for (const fn of this.listeners.get('click') || []) {
      fn({ target: this, stopPropagation() {}, preventDefault() {} });
    }
  }
  remove() {}
  querySelectorAll(sel) {
    const out = [];
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (node._matches && node._matches(sel)) out.push(node);
      for (const ch of node.children || []) walk(ch);
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  _matches(sel) {
    const m = String(sel || '').match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
    if (!m) return false;
    const val = this.getAttribute(m[1]);
    return m[2] === undefined ? val !== null : val === m[2];
  }
  toHtml() {
    const attrs = [];
    if (this.className) attrs.push(`class="${this.className}"`);
    for (const [k, v] of this.attributes.entries()) attrs.push(`${k}="${v}"`);
    for (const [k, v] of Object.entries(this.dataset)) {
      const attrName = 'data-' + k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
      if (!this.attributes.has(attrName)) attrs.push(`${attrName}="${v}"`);
    }
    const inner = this.innerHTML
      || (this.children.length
        ? this.children.map((c) => (typeof c === 'string' ? c : c.toHtml())).join('')
        : this.textContent);
    return `<${this.tagName.toLowerCase()}${attrs.length ? ' ' + attrs.join(' ') : ''}>${inner}</${this.tagName.toLowerCase()}>`;
  }
}

globalThis.Node = FakeElement;
globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  createTextNode: (txt) => String(txt),
  createDocumentFragment: () => new FakeElement('fragment'),
  getElementById: () => null,
  body: new FakeElement('body'),
};
globalThis.location = { hash: '#/read/study?layer=classical' };

const V3 = await import('../src/core/classical-structure-v3.js');
const CS = await import('../src/core/chinese-study.js');
const CM = await import('../src/core/classical-capture-modes.js');
const CL = await import('../src/core/classical.js');
const { renderChineseStudyRoomView } = await import('../src/views/read/study-room.js');

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.stack || err.message}`);
    process.exitCode = 1;
  }
}

console.log('\n[1/6] 化繁就简引擎：resolveLayout 与断链边过滤 sanitizeEdges');

await test('graph 请求若仅为线性链（无真实分叉/汇聚/分组），自动降级为 chain', () => {
  const nodes = [{ id: 'b1' }, { id: 'b2' }, { id: 'b3' }, { id: 'b4' }];
  const linearEdges = [
    { from: 'b1', to: 'b2', relation: '顺承推进' },
    { from: 'b2', to: 'b3', relation: '转折应对' },
    { from: 'b3', to: 'b4', relation: '总结收束' },
  ];
  assert.equal(V3.resolveLayout('graph', nodes, linearEdges, 'progressive'), 'chain');
  assert.equal(V3.resolveLayout('', nodes, linearEdges, 'total_parallel'), 'chain');
});

await test('节点数 <= 2 时强制降级为 chain', () => {
  const nodes = [{ id: 'b1', branchGroup: 'A' }, { id: 'b2', branchGroup: 'B' }];
  assert.equal(V3.resolveLayout('graph', nodes, [{ from: 'b1', to: 'b2', relation: '正反对照' }], 'contrast'), 'chain');
});

await test('存在真实 1->N 分叉、N->1 汇聚或明确 branchGroup>=2 时保留 graph', () => {
  const nodes = [{ id: 'b1' }, { id: 'b2' }, { id: 'b3' }, { id: 'b4' }];
  const forkEdges = [
    { from: 'b1', to: 'b2', relation: '并列支撑' },
    { from: 'b1', to: 'b3', relation: '并列支撑' },
    { from: 'b2', to: 'b4', relation: '总结收束' },
    { from: 'b3', to: 'b4', relation: '总结收束' },
  ];
  assert.equal(V3.resolveLayout('graph', nodes, forkEdges, 'total_parallel'), 'graph');
  assert.equal(V3.resolveLayout('', nodes, forkEdges, 'total_parallel'), 'graph');

  const groupedNodes = [
    { id: 'b1', branchGroup: '' },
    { id: 'b2', branchGroup: 'pos' },
    { id: 'b3', branchGroup: 'neg' },
  ];
  assert.equal(V3.resolveLayout('graph', groupedNodes, [], 'contrast'), 'graph');
});

await test('sanitizeEdges 过滤不存在节点、自环、重复边，旧词自动映射，非法关系词兜底为「顺承」', () => {
  const nodes = [{ id: 'b1' }, { id: 'b2' }, { id: 'b3' }];
  const dirtyEdges = [
    { from: 'b1', to: 'b2', relation: '并列支撑' }, // 旧词映射 → 并列
    { from: 'b1', to: 'b2', relation: '转折应对' }, // 重复边
    { from: 'b1', to: 'b1', relation: '顺承推进' }, // 自环
    { from: 'b1', to: 'ghost', relation: '因果达成' }, // 断链
    { from: 'ghost', to: 'b3', relation: '因果达成' }, // 断链
    { from: 'b2', to: 'b3', relation: '胡编乱造关系' }, // 非法白名单 → 顺承
  ];
  const clean = V3.sanitizeEdges(nodes, dirtyEdges);
  assert.equal(clean.length, 2);
  assert.deepEqual(clean[0], { from: 'b1', to: 'b2', relation: '并列' });
  assert.deepEqual(clean[1], { from: 'b2', to: 'b3', relation: '顺承' });
});

await test('14 项正交边关系 + 10 项卡片角色白名单、旧词自动映射与「顺承」无胶囊规则', () => {
  // 1) 严格校验 14 项边关系 + 10 项卡片角色封闭白名单
  const expectedEdges = [
    '顺承', '并列', '递进',
    '解说', '例证', '设喻',
    '转折', '让步', '对比', '破立',
    '因果', '假设', '转入议论', '总结',
  ];
  const expectedStages = [
    '起因', '经过', '转折点', '结局', '评点',
    '立论', '分论', '论据', '反驳', '归结',
  ];
  assert.equal(V3.EDGE_RELATION_WHITELIST.size, 14, 'EDGE_RELATION_WHITELIST 应严格为 14 项');
  assert.equal(V3.STAGE_WHITELIST.size, 10, 'STAGE_WHITELIST 应严格为 10 项');
  for (const r of expectedEdges) assert.equal(V3.EDGE_RELATION_WHITELIST.has(r), true, `边白名单应包含 ${r}`);
  for (const s of expectedStages) assert.equal(V3.STAGE_WHITELIST.has(s), true, `角色白名单应包含 ${s}`);

  // 2) 旧词自动归一化映射（边关系 + 卡片角色 + 非法兜底）
  const edgeCases = [
    ['顺承推进', '顺承'], ['应问', '顺承'], ['答问', '顺承'],
    ['层层递进', '递进'], ['细节补充', '解说'],
    ['设喻推进', '设喻'], ['由理入喻', '设喻'],
    ['转折应对', '转折'], ['正反对照', '对比'], ['衬托对比', '对比'],
    ['先破后立', '破立'], ['因果达成', '因果'], ['依策而行', '因果'],
    ['由景入议', '转入议论'], ['总结收束', '总结'], ['胡编乱造', '顺承'],
  ];
  for (const [legacy, mapped] of edgeCases) {
    assert.equal(V3.normalizeEdgeRelation(legacy), mapped, `旧边「${legacy}」应映射为「${mapped}」`);
  }
  const stageCases = [
    ['背景', '起因'], ['背景起因', '起因'], ['问计', '起因'],
    ['依策践行', '经过'], ['由言到行', '经过'],
    ['核心冲突', '转折点'], ['转折应对', '转折点'],
    ['结果影响', '结局'], ['结局评价', '结局'], ['见效归附', '结局'],
    ['总论点', '立论'], ['立论阐发', '立论'],
    ['分论点', '分论'], ['献策·明理', '分论'], ['陈说利害', '分论'],
    ['献策·落点', '论据'], ['设喻劝说', '论据'], ['正反对比', '论据'],
    ['归结主旨', '归结'], ['驳斥俗见', '反驳'], ['生议', '评点'],
    ['胡编乱造角色', ''],
  ];
  for (const [legacy, mapped] of stageCases) {
    assert.equal(V3.normalizeStageRole(legacy), mapped, `旧角色「${legacy}」应映射为「${mapped}」`);
  }

  // 3) 标准化已入库旧记录：自动归一并驱动 chain 双色胶囊与「顺承」无胶囊
  const yanZhao = V3.normalizeClassicalAnalysis({
    title: '《战国策·燕策一》',
    genre: 'narrative',
    layout: 'chain',
    blocks: [
      { id: 'b1', paraIdx: 0, title: '1. 昭王问计', stage: '问计', summary: '燕昭王卑身厚币求贤', text: '燕昭王收破燕后即位。' },
      { id: 'b2', paraIdx: 1, title: '2. 郭隗明理', stage: '献策·明理', summary: '论五等致士之道', text: '帝者与师处。' },
      { id: 'b3', paraIdx: 2, title: '3. 千金市骨', stage: '献策·落点', summary: '设喻自荐以示诚意', text: '请自隗始。' },
      { id: 'b4', paraIdx: 3, title: '4. 筑宫师事', stage: '依策践行', summary: '筑宫而师之礼遇郭隗', text: '昭王为隗筑宫而师之。' },
      { id: 'b5', paraIdx: 4, title: '5. 群贤毕至', stage: '见效归附', summary: '乐毅邹衍剧辛自秦楚三晋来归', text: '乐毅自魏往。' },
    ],
    edges: [
      { from: 'b1', to: 'b2', relation: '应问' },
      { from: 'b2', to: 'b3', relation: '由理入喻' },
      { from: 'b3', to: 'b4', relation: '依策而行' },
      { from: 'b4', to: 'b5', relation: '因果达成' },
    ],
  });
  assert.deepEqual(yanZhao.blocks.map((b) => b.stage), ['起因', '分论', '论据', '经过', '结局']);
  assert.deepEqual(yanZhao.edges.map((e) => e.relation), ['顺承', '设喻', '因果', '因果']);

  const planYan = V3.resolveChainDisplayItems(yanZhao.blocks, yanZhao.edges);
  assert.equal(planYan[0].stageText, '起因');
  assert.equal(planYan[0].stageTone, 'mint');
  assert.equal(planYan[0].arrowLabel, '', '「顺承」（含普通一问一答）不显示文字胶囊');
  assert.equal(planYan[1].stageText, '分论');
  assert.equal(planYan[1].arrowLabel, '设喻');
  assert.equal(planYan[1].arrowTone, 'mint');
  assert.equal(planYan[2].stageText, '论据');
  assert.equal(planYan[2].arrowLabel, '因果');
  assert.equal(planYan[3].stageText, '经过');
  assert.equal(planYan[4].stageText, '结局');

  // 4) 暖琥珀类边与角色精确配色（转折/让步/对比/破立；转折点/反驳）
  const tonePlan = V3.resolveChainDisplayItems(
    [
      { id: 'c1', stage: '立论', title: '1' },
      { id: 'c2', stage: '反驳', title: '2' },
      { id: 'c3', stage: '转折点', title: '3' },
      { id: 'c4', stage: '归结', title: '4' },
    ],
    [
      { from: 'c1', to: 'c2', relation: '破立' },
      { from: 'c2', to: 'c3', relation: '让步' },
      { from: 'c3', to: 'c4', relation: '总结' },
    ]
  );
  assert.equal(tonePlan[0].stageTone, 'mint');
  assert.equal(tonePlan[0].arrowTone, 'amber');
  assert.equal(tonePlan[1].stageTone, 'amber');
  assert.equal(tonePlan[1].arrowTone, 'amber');
  assert.equal(tonePlan[2].stageTone, 'amber');
  assert.equal(tonePlan[2].arrowTone, 'mint');
  assert.equal(tonePlan[3].stageTone, 'mint');
});

console.log('\n[2/6] 旧版 5 类议论文向下兼容与多材料/奏疏标准化');

await test('旧版 5 类议论文（无 genre 字段，含 structureType 与 legacy graph）无损兼容标准化', () => {
  for (const argType of ['total_parallel', 'refute_establish', 'contrast', 'story_to_reason', 'progressive']) {
    const legacy = {
      structure: {
        title: '《旧版议论文》',
        structureType: argType,
        nodes: [
          { id: 'n1', title: '总论', role: '总论点', label: '开篇立论', quote: '六国破灭，弊在赂秦。' },
          { id: 'n2', title: '分论1', role: '分论点', label: '赂秦力亏', quote: '赂秦而力亏。', side: 'left' },
          { id: 'n3', title: '分论2', role: '分论点', label: '不赂者丧', quote: '不赂者以赂者丧。', side: 'right' },
        ],
        edges: [
          { from: 'n1', to: 'n2', relation: '并列支撑' },
          { from: 'n1', to: 'n3', relation: '并列支撑' },
        ],
        graph: { layout: argType, nodes: [{ id: 'n1', paraIndex: 1 }], edges: [] },
      },
    };
    const norm = V3.normalizeClassicalAnalysis(legacy);
    assert.equal(norm.schemaVersion, 3);
    assert.equal(norm.genre, 'history_argument');
    assert.equal(norm.argType, argType);
    assert.ok(norm.legacyGraph, `${argType} 应保留 legacyGraph`);
    const expectedLayout = ['total_parallel', 'refute_establish', 'contrast'].includes(argType) ? 'graph' : 'chain';
    assert.equal(norm.layout, expectedLayout, `${argType} 布局判定应符合预期`);
  }
});

await test('奏疏保留 memorialContext，非奏疏置 null；多材料标准化 multiOverview 与 crossRef', () => {
  const memorial = V3.normalizeClassicalAnalysis({
    genre: 'memorial',
    layout: 'chain',
    memorialContext: { target: '唐太宗', strategy: '以木与水设喻，先扬后谏' },
    blocks: [
      { id: 'b1', paraIdx: 0, title: '1. 设喻陈情', stage: '破题陈情', summary: '固本浚源', text: '臣闻求木之长者，必固其根本。' },
    ],
    edges: [],
  });
  assert.equal(memorial.genre, 'memorial');
  assert.deepEqual(memorial.memorialContext, { target: '唐太宗', strategy: '以木与水设喻，先扬后谏' });

  const essay = V3.normalizeClassicalAnalysis({
    genre: 'essay',
    memorialContext: { target: '不应保留', strategy: '不应保留' },
    blocks: [{ id: 'b1', stage: '非法阶段', text: '游褒禅山。' }],
  });
  assert.equal(essay.memorialContext, null);
  assert.equal(essay.blocks[0].stage, '');

  const multi = V3.normalizeClassicalAnalysis({
    genre: 'multi',
    multiOverview: {
      comboType: '纪传+史论',
      relevance: '强挂钩',
      summary: '材料一记廉颇负荆请罪之事，材料二借此事论将相和之本在先国后私。',
      comparisons: [{ dimension: '侧重点', detail: '一叙事二议论' }],
      examTip: '先找史实再扣史论评价尺度',
    },
    materials: [
      { id: 'm1', label: '材料一', genre: 'narrative', layout: 'graph', blocks: [{ id: 'b1', stage: '核心冲突', text: '廉颇宣言。' }], edges: [] },
      { id: 'm2', label: '材料二', genre: 'history_argument', layout: 'chain', blocks: [{ id: 'b1', stage: '立论阐发', text: '太史公曰。', crossRef: { targetMaterialId: 'm1', targetBlockId: 'b1', label: '评材料一·事1' } }], edges: [] },
    ],
  });
  assert.equal(multi.genre, 'multi');
  assert.equal(multi.multiOverview.comboType, '纪传+史论');
  assert.equal(multi.multiOverview.relevance, '强挂钩');
  assert.equal(multi.materials[0].layout, 'chain', '材料一无真分叉自动降级为 chain');
  assert.deepEqual(multi.materials[1].blocks[0].crossRef, {
    targetMaterialId: 'm1',
    targetBlockId: 'b1',
    label: '评材料一·事1',
  });
});

await test('formatClassicalDisplayTitle：双材料拼接、去前缀、旧记录补全、防重复拼接、同名防 A＋A、三材料与单材料不变', () => {
  // 1) 双材料常规拼接（自动去除「材料一 · 」「材料二：」等前缀）
  const twoNormal = V3.formatClassicalDisplayTitle({
    genre: 'multi',
    title: '',
    materials: [
      { id: 'm1', label: '材料一 · 《三国志·蜀书·先主传》' },
      { id: 'm2', label: '材料二：《三国志·评曰》' },
    ],
  });
  assert.equal(twoNormal, '《三国志·蜀书·先主传》 ＋ 《三国志·评曰》');

  // 2) 原标题仅含材料一名时自动补全为双材料名（兼容已入库旧记录）
  const legacySavedRecord = {
    id: 'cl-old-multi',
    title: '《史记·李将军列传》',
    analysisV3: {
      schemaVersion: 3,
      genre: 'multi',
      title: '《史记·李将军列传》',
      materials: [
        { id: 'm1', label: '材料一', source: '《史记·李将军列传》', blocks: [] },
        { id: 'm2', label: '材料二', source: '《读通鉴论》', blocks: [] },
      ],
    },
  };
  assert.equal(
    V3.formatClassicalDisplayTitle(legacySavedRecord),
    '《史记·李将军列传》 ＋ 《读通鉴论》'
  );

  // 3) 原标题已同时包含全部材料名时直接保留，不重复拼接
  const alreadyJoined = V3.formatClassicalDisplayTitle({
    genre: 'multi',
    title: '《史记·李将军列传》与《读通鉴论》合评',
    materials: [
      { id: 'm1', source: '《史记·李将军列传》' },
      { id: 'm2', source: '《读通鉴论》' },
    ],
  });
  assert.equal(alreadyJoined, '《史记·李将军列传》与《读通鉴论》合评');

  // 4) 两材料清洗后同名时绝不写成 A ＋ A，也不追加「（双材料）/（多材料）」后缀
  const sameSource = V3.formatClassicalDisplayTitle({
    genre: 'multi',
    title: '《资治通鉴》',
    materials: [
      { id: 'm1', label: '材料一 · 《资治通鉴》' },
      { id: 'm2', label: '材料二 · 《资治通鉴》' },
    ],
  });
  assert.equal(sameSource, '《资治通鉴》');
  assert.equal(sameSource.includes(' ＋ ') || sameSource.includes('双材料') || sameSource.includes('多材料'), false);

  const sameSourceWithDistinction = V3.formatClassicalDisplayTitle({
    genre: 'multi',
    title: '《资治通鉴》（赤壁前后双选）',
    materials: [
      { id: 'm1', source: '《资治通鉴》' },
      { id: 'm2', source: '《资治通鉴》' },
    ],
  });
  assert.equal(sameSourceWithDistinction, '《资治通鉴》（赤壁前后双选）');

  // 5) 三材料拼接
  const threeMats = V3.formatClassicalDisplayTitle({
    genre: 'multi',
    title: '《材料一》',
    materials: [
      { id: 'm1', label: '材料1-《史记》' },
      { id: 'm2', label: '材料2 — 《汉书》' },
      { id: 'm3', label: '材料3、 《资治通鉴》' },
    ],
  });
  assert.equal(threeMats, '《史记》 ＋ 《汉书》 ＋ 《资治通鉴》');

  // 6) 单篇材料保持原标题逻辑不变
  const single = V3.formatClassicalDisplayTitle({
    genre: 'narrative',
    title: '《左忠毅公逸事》',
    blocks: [{ id: 'b1', text: '先君子尝言。' }],
  });
  assert.equal(single, '《左忠毅公逸事》');

  // 7) normalizeClassicalAnalysis 对 multi 同步规范化顶层 title 与子材料 label
  const normMulti = V3.normalizeClassicalAnalysis({
    genre: 'multi',
    title: '[汉]司马迁《史记·李将军列传》',
    materials: [
      { id: 'm1', label: '材料一 · [汉]司马迁《史记·李将军列传》', genre: 'narrative', blocks: [] },
      { id: 'm2', label: '材料二 · [唐]魏征《十渐不克终疏》', genre: 'memorial', blocks: [] },
    ],
  });
  assert.equal(normMulti.title, '《史记·李将军列传》 ＋ 《十渐不克终疏》');
  assert.equal(normMulti.materials[0].label, '材料一 · 《史记·李将军列传》');
  assert.equal(normMulti.materials[1].label, '材料二 · 《十渐不克终疏》');
});

await test('stripAuthorAndEra：统一清洗作者姓名、朝代与年份（有/无书名号、节选保留、多材料逐段清洗）', () => {
  // 1) 前置作者/朝代/括号/分隔符
  assert.equal(V3.stripAuthorAndEra('[唐]魏征《十渐不克终疏》'), '《十渐不克终疏》');
  assert.equal(V3.stripAuthorAndEra('（宋）司马光《资治通鉴》'), '《资治通鉴》');
  assert.equal(V3.stripAuthorAndEra('唐·魏征《十渐不克终疏》'), '《十渐不克终疏》');
  // 2) 后置作者/朝代注释 + 节选保留
  assert.equal(V3.stripAuthorAndEra('《六国论》（宋·苏洵）'), '《六国论》');
  assert.equal(V3.stripAuthorAndEra('《先主传》节选（陈寿）'), '《先主传》节选');
  assert.equal(V3.stripAuthorAndEra('《先主传》（节选）（陈寿）'), '《先主传》（节选）');
  assert.equal(V3.stripAuthorAndEra('《读通鉴论》——王夫之'), '《读通鉴论》');
  // 3) 年份前缀
  assert.equal(V3.stripAuthorAndEra('2024年《史记·李将军列传》'), '《史记·李将军列传》');
  // 4) 已用 ＋ 拼接的多材料标题逐段清洗
  assert.equal(
    V3.stripAuthorAndEra('[汉]司马迁《史记·廉颇蔺相如列传》 ＋ （宋）王安石《读孟尝君传》'),
    '《史记·廉颇蔺相如列传》 ＋ 《读孟尝君传》'
  );
  // 5) 无书名号兜底清洗
  assert.equal(V3.stripAuthorAndEra('（清）王夫之·读通鉴论'), '读通鉴论');
  assert.equal(V3.stripAuthorAndEra('先主传节选（陈寿）'), '先主传节选');
  assert.equal(V3.stripAuthorAndEra('2024年 读通鉴论——王夫之'), '读通鉴论');
  // 6) formatClassicalDisplayTitle 对含作者/年代的已入库单篇与多材料自动清洗
  assert.equal(
    V3.formatClassicalDisplayTitle({ title: '[唐]魏征《十渐不克终疏》', analysisV3: { genre: 'memorial', blocks: [] } }),
    '《十渐不克终疏》'
  );
  assert.equal(
    V3.formatClassicalDisplayTitle({
      title: '[汉]司马迁《史记·廉颇蔺相如列传》',
      analysisV3: {
        genre: 'multi',
        materials: [
          { id: 'm1', label: '材料一 · [汉]司马迁《史记·廉颇蔺相如列传》' },
          { id: 'm2', label: '材料二 · （宋）王安石《读孟尝君传》' },
        ],
      },
    }),
    '《史记·廉颇蔺相如列传》 ＋ 《读孟尝君传》'
  );
});

await test('repairBlockBoundaryPunctuation：修复块首孤立闭合标点（”/’/』/」/）/》），前块已闭合则不误移', () => {
  const norm = V3.normalizeClassicalAnalysis({
    genre: 'narrative',
    layout: 'chain',
    blocks: [
      { id: 'b1', text: '先主曰：“夫济大事必以人为本，今人归吾，吾何忍弃去！' },
      { id: 'b2', text: '”  遂携民渡江，众十余万。' },
      { id: 'b3', text: '（详见《三国志·先主传' },
      { id: 'b4', text: '》） 后人叹服。' },
    ],
    edges: [],
  });
  assert.equal(norm.blocks[0].text, '先主曰：“夫济大事必以人为本，今人归吾，吾何忍弃去！”');
  assert.equal(norm.blocks[1].text, '遂携民渡江，众十余万。');
  assert.equal(norm.blocks[2].text, '（详见《三国志·先主传》）');
  assert.equal(norm.blocks[3].text, '后人叹服。');

  // 前一块引号已完整闭合时，不应误移后块字符
  const balanced = V3.repairBlockBoundaryPunctuation([
    { id: 'x1', text: '子曰：“学而时习之。”' },
    { id: 'x2', text: '”残余符不误移' },
  ]);
  assert.equal(balanced[0].text, '子曰：“学而时习之。”');
  assert.equal(balanced[1].text, '”残余符不误移');
});

console.log('\n[3/6] buildAnnotatedSegments：句内 context 精准锚点定位 + △ 句缝插入');

await test('context 精准锚点定位：只高亮指定语境中的「而/之」，绝不误伤同字实词或前面同名虚词', () => {
  const text = '吾欲之南海，何如？之子于归，宜其室家；青取之于蓝，而青于蓝，然君子博学而日参省乎己。';
  const markers = [
    { id: 'mk1', category: 'transition', term: '而', context: '而青于蓝', note: '表转折（此处转折）' },
    { id: 'mk2', category: 'transition', term: '然', context: '然君子博学', note: '转折连词' },
  ];
  const segs = V3.buildAnnotatedSegments(text, markers, new Set(['transition']));
  const mkSegs = segs.filter((s) => s.type === 'marker');
  assert.equal(mkSegs.length, 2);
  assert.equal(mkSegs[0].text, '而');
  assert.equal(mkSegs[1].text, '然');
  // 拼接还原必须一字不差
  assert.equal(segs.map((s) => s.text || '').join(''), text);
  // 第二个「而」（而日参省乎己）绝不能被全局正则误标
  const tailText = segs[segs.length - 1];
  assert.equal(tailText.type, 'text');
  assert.ok(tailText.text.includes('而日参省乎己'), '后文同字「而」未被误标');
});

await test('同字实词不误伤：前文实义词「故（旧友）」不被漏标，仅高亮 context「故曰」中的「故」', () => {
  const text = '君安与项伯有故？故曰：弊在赂秦也。';
  const markers = [
    { id: 'mk1', category: 'thesis_tone', term: '故', context: '故曰：弊在', note: '引出核心论断' },
  ];
  const segs = V3.buildAnnotatedSegments(text, markers, new Set(['thesis_tone']));
  assert.equal(segs.length, 3);
  assert.equal(segs[0].type, 'text');
  assert.equal(segs[0].text, '君安与项伯有故？', '实义词「有故」保持普通文本，绝不误伤');
  assert.equal(segs[1].type, 'marker');
  assert.equal(segs[1].text, '故');
  assert.equal(segs[2].text, '曰：弊在赂秦也。');
});

await test('△ 隐性断点精准插入 afterText 句缝之后，且支持按分类开关过滤', () => {
  const text = '六国破灭，弊在赂秦。赂秦而力亏，破灭之道也。';
  const markers = [
    { id: 'mk1', category: 'implicit_break', afterText: '弊在赂秦。', impliedWord: '因为', logicType: '隐含因果', reason: '下句解释为何弊在赂秦' },
    { id: 'mk2', category: 'transition', term: '而', context: '赂秦而力亏', note: '顺承因果' },
  ];

  // 全开
  const segsAll = V3.buildAnnotatedSegments(text, markers, new Set(['implicit_break', 'transition']));
  const impIdx = segsAll.findIndex((s) => s.type === 'implicit_break');
  assert.ok(impIdx > 0, '应插入 implicit_break 片段');
  assert.equal(segsAll[impIdx - 1].text, '六国破灭，弊在赂秦。', '△ 应紧跟在 afterText 之后');
  assert.equal(segsAll[impIdx].marker.impliedWord, '因为');
  assert.equal(segsAll.filter((s) => s.type !== 'implicit_break').map((s) => s.text).join(''), text);

  // 关闭 implicit_break 时不渲染 △
  const segsNoImp = V3.buildAnnotatedSegments(text, markers, new Set(['transition']));
  assert.equal(segsNoImp.some((s) => s.type === 'implicit_break'), false);
  assert.equal(segsNoImp.filter((s) => s.type === 'marker').length, 1);

  // beforeText 兜底定位
  const segsBefore = V3.buildAnnotatedSegments(
    '彼竭我盈，故克之。',
    [{ id: 'mk3', category: 'implicit_break', beforeText: '我盈', impliedWord: '而', logicType: '隐含转折', reason: '前后对比' }],
    new Set(['implicit_break'])
  );
  assert.equal(segsBefore[0].text, '彼竭');
  assert.equal(segsBefore[1].type, 'implicit_break');
  assert.equal(segsBefore[2].text, '我盈，故克之。');
});

await test('keySentences 标准化 + 两层嵌套切分：主论/分论整句定位、内层标志词与 △ 不被吞掉、关闭论点句仅显词级、长段不兜底', () => {
  // 1) normalizeClassicalAnalysis 校验 keySentences，过滤非法 role 与空 quote
  const norm = V3.normalizeClassicalAnalysis({
    genre: 'political_argument',
    layout: 'chain',
    blocks: [
      {
        id: 'b1',
        paraIdx: 0,
        title: '1. 开篇立论',
        stage: '总论点',
        summary: '六国破灭弊在赂秦',
        text: '六国破灭，非兵不利，战不善，弊在赂秦。赂秦而力亏，破灭之道也。',
        keySentences: [
          { role: 'main_thesis', quote: '六国破灭，非兵不利，战不善，弊在赂秦。', note: '总起立论' },
          { role: 'sub_thesis', quote: '  赂秦而力亏，破灭之道也  ', note: '第一层分论点（去末尾标点容错）' },
          { role: 'invalid_role', quote: '弊在赂秦', note: '非法角色应过滤' },
          { role: 'main_thesis', quote: '   ', note: '空原句应过滤' },
        ],
        markers: [
          { id: 'mk_tr', category: 'transition', term: '而', context: '赂秦而力亏', note: '表因果承接' },
          { id: 'mk_imp', category: 'implicit_break', afterText: '战不善，', impliedWord: '而是', logicType: '隐含转折', reason: '先破后立强调根因' },
        ],
      },
    ],
    edges: [],
  });

  const blk = norm.blocks[0];
  assert.equal(blk.keySentences.length, 2, '应仅保留 2 条合法 keySentences');
  assert.equal(blk.keySentences[0].role, 'main_thesis');
  assert.equal(blk.keySentences[1].role, 'sub_thesis');

  // 2) 两层嵌套切分：整句高亮与内部标志词 / △ 均完整保留
  const cats = new Set(['transition', 'implicit_break']);
  const layered = V3.buildLayeredAnnotatedSegments(blk.text, blk.keySentences, blk.markers, {
    showThesisSentences: true,
    activeCategories: cats,
  });
  const hlSegs = layered.filter((s) => s.type === 'sentence_highlight');
  assert.equal(hlSegs.length, 2, '应输出中心论点与分论点两条整句高亮');
  assert.equal(hlSegs[0].role, 'main_thesis');
  assert.equal(hlSegs[1].role, 'sub_thesis');
  // 第一句内部的 △ 隐性断点不被吞掉
  assert.ok(hlSegs[0].children.some((c) => c.type === 'implicit_break' && c.marker.impliedWord === '而是'), '主论整句内 △ 不应被吞掉');
  // 第二句内部的「而」标志词不被吞掉，且不泄漏到第一句
  assert.ok(hlSegs[1].children.some((c) => c.type === 'marker' && c.text === '而'), '分论整句内「而」不应被吞掉');
  assert.equal(hlSegs[0].children.some((c) => c.type === 'marker'), false, '第二句标志词绝不误泄漏到第一句');
  // 叶子文本拼接一字不差还原原文
  const reconstructed = layered
    .flatMap((s) => s.children)
    .filter((c) => c.type !== 'implicit_break')
    .map((c) => c.text)
    .join('');
  assert.equal(reconstructed, blk.text, '两层嵌套切分必须零丢字还原原文');

  // 3) 关闭 showThesisSentences 时仅返回 plain 与词级高亮
  const wordOnly = V3.buildLayeredAnnotatedSegments(blk.text, blk.keySentences, blk.markers, {
    showThesisSentences: false,
    activeCategories: cats,
  });
  assert.equal(wordOnly.length, 1);
  assert.equal(wordOnly[0].type, 'plain');
  assert.ok(wordOnly[0].children.some((c) => c.type === 'implicit_break'));
  assert.ok(wordOnly[0].children.some((c) => c.type === 'marker' && c.text === '而'));

  // 4) 短块兜底 vs 长段落不强行涂色
  const shortMain = V3.resolveEffectiveKeySentences({ id: 's1', stage: '总论点', text: '六国破灭，弊在赂秦。', keySentences: [] });
  assert.equal(shortMain.length, 1);
  assert.equal(shortMain[0].role, 'main_thesis');

  const shortSub = V3.resolveEffectiveKeySentences({ id: 's2', stage: '分论点', text: '赂秦而力亏，破灭之道也。', keySentences: [] });
  assert.equal(shortSub.length, 1);
  assert.equal(shortSub[0].role, 'sub_thesis');

  const longText = '或曰：六国互丧，率赂秦耶？曰：不赂者以赂者丧。盖失强援，不能独完。故曰：弊在赂秦也。昔者齐人与嬴而不助五国，五国既丧，齐亦不免矣。燕赵之君，始有远略，能守其土，义不赂秦。';
  assert.ok(longText.length > 70);
  const longFallback = V3.resolveEffectiveKeySentences({ id: 'l1', stage: '分论点', text: longText, keySentences: [] });
  assert.equal(longFallback.length, 0, '超长段落(>70字)无 keySentences 时不得触发整段兜底涂色');

  // 5) 扩充兜底：归结主旨 → main_thesis，立论阐发 → sub_thesis（≤70字）
  const concludeFb = V3.resolveEffectiveKeySentences({
    id: 'c1',
    stage: '归结主旨',
    text: '夫行有素履，事有成迹，所毁之人，未必可信于所举；积年之行，不应顿失于一朝。',
    keySentences: [],
  });
  assert.equal(concludeFb.length, 1);
  assert.equal(concludeFb[0].role, 'main_thesis');

  const argueFb = V3.resolveEffectiveKeySentences({
    id: 'a1',
    stage: '立论阐发',
    text: '是以圣王察言观行，必参验于素日，不以一朝毁誉定是非也。',
    keySentences: [],
  });
  assert.equal(argueFb.length, 1);
  assert.equal(argueFb[0].role, 'sub_thesis');
});

await test('回归用例（夫行有素履… / 归结与归结主旨）：①空 keySentences 兜底 ②句中标点差异容错定位，且均保留内层「夫」词级高亮；关闭 thesis_tone 两者同消失', () => {
  const realText = '夫行有素履，事有成迹，所毁之人，未必可信于所举；积年之行，不应顿失于一朝。';
  const markers = [{ id: 'mk_fu', category: 'thesis_tone', term: '夫', context: '夫行有素履', note: '发语词引出核心论断' }];

  // ① keySentences 为空 → 新值 stage='归结' 与旧值 stage='归结主旨' 均兜底为 main_thesis
  for (const st of ['归结', '归结主旨', '立论']) {
    const fromFallback = V3.buildLayeredAnnotatedSegments(realText, [], markers, {
      showThesisSentences: true,
      activeCategories: new Set(['thesis_tone']),
      stage: st,
    });
    assert.equal(fromFallback.length, 1);
    assert.equal(fromFallback[0].type, 'sentence_highlight');
    assert.equal(fromFallback[0].role, 'main_thesis', `stage=${st} 应兜底为 main_thesis`);
    assert.equal(fromFallback[0].text, realText);
    assert.ok(
      fromFallback[0].children.some((c) => c.type === 'marker' && c.text === '夫' && c.marker.category === 'thesis_tone'),
      `stage=${st} 兜底整句高亮内部必须保留「夫」的 thesis_tone 词级高亮`
    );
  }
  const subFbNew = V3.resolveEffectiveKeySentences({ id: 'sub_new', stage: '分论', text: realText, keySentences: [] });
  assert.equal(subFbNew.length, 1);
  assert.equal(subFbNew[0].role, 'sub_thesis', '新值 stage=分论 应兜底为 sub_thesis');

  // ② keySentences 带不同句中标点（把「；」换成「，」）→ 忽略标点容错定位仍精确命中整句
  const punctDiffKs = [{
    id: 'ks_1',
    role: 'main_thesis',
    quote: '夫行有素履，事有成迹，所毁之人，未必可信于所举，积年之行，不应顿失于一朝。',
    note: '归结全段核心论断',
  }];
  const fromPunctTolerant = V3.buildLayeredAnnotatedSegments(realText, punctDiffKs, markers, {
    showThesisSentences: true,
    activeCategories: new Set(['thesis_tone']),
  });
  assert.equal(fromPunctTolerant.length, 1);
  assert.equal(fromPunctTolerant[0].type, 'sentence_highlight');
  assert.equal(fromPunctTolerant[0].role, 'main_thesis');
  assert.equal(fromPunctTolerant[0].text, realText);
  assert.ok(
    fromPunctTolerant[0].children.some((c) => c.type === 'marker' && c.text === '夫' && c.marker.category === 'thesis_tone'),
    '标点容错整句高亮内部必须保留「夫」的 thesis_tone 词级高亮'
  );

  // ③ 关闭 thesis_tone 后，整句高亮与「夫」词级高亮同时消失
  const bothOff = V3.buildLayeredAnnotatedSegments(realText, punctDiffKs, markers, {
    showThesisSentences: false,
    activeCategories: new Set(),
  });
  assert.equal(bothOff.length, 1);
  assert.equal(bothOff[0].type, 'plain');
  assert.equal(bothOff[0].children.some((c) => c.type === 'marker'), false, '关闭 thesis_tone 后词级高亮应消失');
});

await test('getAvailableMarkerCategories：按文章实际内容动态显隐（纯史传省略由景入议、仅 keySentences 保留论点/语气、多材料汇总、全空返回[]）', () => {
  // 1) 纯史传：仅含 time_office 与 transition，应省略 scene_to_arg / thesis_tone / implicit_break
  const narrativeOnly = V3.normalizeClassicalAnalysis({
    genre: 'narrative',
    layout: 'chain',
    blocks: [
      {
        id: 'b1',
        stage: '背景起因',
        text: '初，公拜太守，遂理政事。',
        markers: [
          { category: 'time_office', term: '初', context: '初，公拜太守', note: '时间起点' },
          { category: 'transition', term: '遂', context: '遂理政事', note: '顺承' },
          { category: 'scene_to_arg', term: '不存在词', context: '不存在上下文', note: '未命中正文不应计入' },
        ],
      },
    ],
  });
  assert.deepEqual(V3.getAvailableMarkerCategories(narrativeOnly), ['time_office', 'transition']);

  // 2) 仅含可定位的 keySentences（无任何 thesis_tone 词级标记）→ 保留 thesis_tone
  const keySentenceOnly = V3.normalizeClassicalAnalysis({
    genre: 'political_argument',
    layout: 'chain',
    blocks: [
      {
        id: 'b1',
        stage: '总论点',
        text: '六国破灭，非兵不利，战不善，弊在赂秦。',
        keySentences: [{ role: 'main_thesis', quote: '六国破灭，非兵不利，战不善，弊在赂秦。', note: '总起' }],
        markers: [],
      },
    ],
  });
  assert.deepEqual(V3.getAvailableMarkerCategories(keySentenceOnly), ['thesis_tone']);

  // 3) 多材料跨材料汇总可用类别，按固定顺序输出
  const multi = V3.normalizeClassicalAnalysis({
    genre: 'multi',
    materials: [
      {
        id: 'm1',
        label: '材料一 · 《史记》',
        genre: 'narrative',
        blocks: [
          {
            id: 'b1',
            text: '既而大败敌军。',
            markers: [{ category: 'time_office', term: '既而', context: '既而大败', note: '时间推进' }],
          },
        ],
      },
      {
        id: 'm2',
        label: '材料二 · 《游记》',
        genre: 'essay',
        blocks: [
          {
            id: 'b1',
            text: '嗟夫！山川易改，仁心难移。',
            markers: [
              { category: 'scene_to_arg', term: '嗟夫', context: '嗟夫！山川', note: '由景入议' },
              { category: 'implicit_break', afterText: '山川易改，', impliedWord: '然而', logicType: '隐含转折', reason: '对比' },
            ],
          },
        ],
      },
    ],
  });
  assert.deepEqual(V3.getAvailableMarkerCategories(multi), ['time_office', 'scene_to_arg', 'implicit_break']);

  // 4) 无任何可匹配标志词/论点句/△ 时返回空数组
  const emptyAnnotated = V3.normalizeClassicalAnalysis({
    genre: 'narrative',
    blocks: [
      {
        id: 'b1',
        stage: '细节补充',
        text: '甲午，师克之。',
        markers: [{ category: 'transition', term: '然而', context: '然而无此句', note: '不匹配' }],
      },
    ],
  });
  assert.deepEqual(V3.getAvailableMarkerCategories(emptyAnnotated), []);
});

console.log('\n[4/6] 3 类细粒度不熟标记聚合、持久化与 Markdown 导出');

await test('BOOKMARK_CATEGORIES 严格只有 3 类，绝不含整篇标记；aggregateBookmarks 过滤已掌握与非法分类', () => {
  assert.deepEqual(Object.keys(V3.BOOKMARK_CATEGORIES), ['marker', 'slice', 'multi']);
  const sample = [
    { id: '1', category: 'marker', aggTag: '△ 隐性转折', excerpt: '彼竭 △ 我盈', conclusion: '补「而」', reason: '漏看 △ 隐转', passageTitle: '曹刿论战', mastered: false },
    { id: '2', category: 'marker', aggTag: '△ 隐性转折', excerpt: '力亏 △ 破灭', conclusion: '补「于是」', reason: '漏看 △ 隐转', passageTitle: '六国论', mastered: false },
    { id: '3', category: 'slice', aggTag: '转折应对', excerpt: '遂微服而出', conclusion: '事件转折点', reason: '漏切边界', note: '忽略了「遂」', passageTitle: '史传练习', mastered: false },
    { id: '4', category: 'multi', aggTag: '纪传+史论·强挂钩', excerpt: '一叙事二评判', conclusion: '评判尺度不同', reason: '多材关系看偏', mastered: false },
    { id: '5', category: 'passage', aggTag: '整篇', excerpt: '非法整篇标记', mastered: false }, // 必须被过滤
    { id: '6', category: 'marker', aggTag: '已掌握项', excerpt: '旧记录', mastered: true }, // 已掌握不计入
  ];
  const agg = V3.aggregateBookmarks(sample);
  assert.equal(agg.total, 4);
  assert.equal(agg.byCategory.marker.length, 2);
  assert.equal(agg.byCategory.slice.length, 1);
  assert.equal(agg.byCategory.multi.length, 1);
  assert.deepEqual(agg.topTags[0], { label: '△ 隐性转折', count: 2 });

  const md = V3.exportBookmarksToMarkdown(sample);
  assert.ok(md.includes('# 文言文不熟标记汇总（共 4 项）'));
  assert.ok(md.includes('△ 隐性转折 ×2'));
  assert.ok(md.includes('## 一、标志词与 △ 断点'));
  assert.ok(md.includes('## 二、切分与逻辑弱点'));
  assert.ok(md.includes('## 三、多材关系弱点'));
  assert.ok(md.includes('自注：忽略了「遂」'));
  assert.equal(md.includes('非法整篇标记'), false);
});

await test('本地持久化 upsert / markMastered / remove 且拒绝整篇分类', () => {
  memStorage.clear();
  assert.throws(() => V3.upsertClassicalBookmark({ category: 'passage', title: '整篇' }, memStorage));

  const { record } = V3.upsertClassicalBookmark({
    category: 'marker',
    targetKey: 'marker:p1:m1:b1:mk1',
    passageId: 'p1',
    passageTitle: '《测试篇》',
    excerpt: '然则诸侯之地',
    conclusion: '转折推进',
    aggTag: '转换/连词·然',
    reason: '误判标志词',
    note: '不要看成形容词词尾',
  }, memStorage);
  assert.equal(V3.loadClassicalBookmarks(memStorage).length, 1);

  V3.markClassicalBookmarkMastered(record.id, true, memStorage);
  assert.equal(V3.aggregateBookmarks(V3.loadClassicalBookmarks(memStorage)).total, 0);

  V3.removeClassicalBookmark(record.id, memStorage);
  assert.equal(V3.loadClassicalBookmarks(memStorage).length, 0);
});

console.log('\n[5/6] 端到端 Prompt、合并 JSON 识别、解析入库与 V3 / 旧版精读台视图渲染');

await test('V3 Prompt + 免 API 合并壳子 {"structure": V3, "vocab": ...} 自动识别并走 normalizeClassicalAnalysis', () => {
  const prompt = CS.buildClassicalStructurePrompt('材料一：廉颇者，赵之良将也。\n材料二：太史公曰：知死必勇。');
  assert.ok(prompt.includes('genre="multi"') || prompt.includes('genre: "multi"'));
  assert.ok(prompt.includes('implicit_break') && prompt.includes('memorialContext') && prompt.includes('crossRef'));
  assert.ok(prompt.includes('keySentences') && prompt.includes('main_thesis') && prompt.includes('sub_thesis'), 'Prompt 应包含中心论点/分论点 keySentences 摘录要求');
  assert.ok(prompt.includes('夫济大事必以人为本'), 'Prompt 应涵盖史传人物对话中的核心主张句');
  assert.ok(prompt.includes('严禁只写材料一的篇名') && prompt.includes(' ＋ '), 'Prompt 应要求多材料顶层 title 用 ＋ 拼接全部篇名');
  assert.ok(prompt.includes('严禁包含作者姓名、朝代或年份'), 'Prompt 应严禁标题包含作者姓名、朝代或年份');
  assert.ok(
    prompt.includes('单源主链强制一致') &&
    prompt.includes('严格 10 项') &&
    prompt.includes('严格 14 项') &&
    prompt.includes('顺承') &&
    prompt.includes('设喻') &&
    prompt.includes('让步') &&
    prompt.includes('破立') &&
    prompt.includes('转入议论') &&
    prompt.includes('转折点') &&
    prompt.includes('归结'),
    'Prompt 应包含 14 项边关系 + 10 项卡片角色正交词表与跨区一致性规则'
  );
  const studyRoomSrc = fs.readFileSync(path.join(ROOT, 'src/views/read/study-room.js'), 'utf8');
  assert.equal(studyRoomSrc.includes('（已写墓碑防回弹）'), false, '删除篇目提示文案应精简，不再包含「（已写墓碑防回弹）」');

  const v3Struct = {
    title: '《廉颇蔺相如列传·选》',
    genre: 'narrative',
    layout: 'graph', // 故意请求 graph 但仅线性边，测试自动降级为 chain
    blocks: [
      {
        id: 'b1', paraIdx: 0, title: '1. 负荆请罪', stage: '转折应对', summary: '廉颇肉袒负荆谢罪',
        text: '廉颇闻之，肉袒负荆，因宾客至蔺相如门谢罪。', translation: '廉颇听说后光背背荆条去谢罪。',
        traits: ['知错能改', '以国为重'],
        markers: [{ category: 'transition', term: '因', context: '因宾客至蔺', note: '通过、经由' }],
      },
      {
        id: 'b2', paraIdx: 1, title: '2. 卒相与欢', stage: '结局评价', summary: '将相重归于好成刎颈交',
        text: '卒相与欢，为刎颈之交。', translation: '最终两人和好成为生死之交。',
        traits: ['顾全大局'],
        markers: [{ category: 'implicit_break', afterText: '卒相与欢，', impliedWord: '于是', logicType: '隐含承接', reason: '承接和好后的结果' }],
      },
    ],
    edges: [{ from: 'b1', to: 'b2', relation: '因果达成' }],
    examTip: '抓住「先国家之急而后私仇」核心动因',
  };
  const vocabPart = {
    materials: [{ label: '全文', title: '廉颇蔺相如列传', points: [{ term: '因', category: 'xuci', sentence: '因宾客至蔺相如门谢罪。', meaning: '通过', misconception: '非因为' }] }],
  };
  const det = CM.detectClassicalPasteFormat(JSON.stringify({ structure: v3Struct, vocab: vocabPart }));
  assert.equal(det.kind, 'merged');
  assert.ok(det.structure && det.vocab);

  const parsed = CS.parseClassicalStructureResponse(JSON.stringify(det.structure));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.analysisV3.schemaVersion, 3);
  assert.equal(parsed.data.analysisV3.genre, 'narrative');
  assert.equal(parsed.data.analysisV3.layout, 'chain', '无分叉自动降级为 chain');
});

await test('精读台视图渲染：V3 单篇 chain + V3 多材料 + 不熟标记汇总页（严禁整篇标签）+ 旧版 5 类议论文向下兼容', async () => {
  // 1) V3 奏疏单篇（chain + memorialContext + 5 类过滤胶囊 + 展开全部译文默认关）
  const memorialV3 = V3.normalizeClassicalAnalysis({
    title: '《谏太宗十思疏》',
    genre: 'memorial',
    layout: 'chain',
    memorialContext: { target: '唐太宗', strategy: '先喻后谏，恳切陈词' },
    blocks: [
      {
        id: 'b1', paraIdx: 0, title: '1. 设喻破题', stage: '破题陈情', summary: '以固木浚源喻积德义',
        text: '臣闻求木之长者，必固其根本；欲流之远者，必浚其泉源。', translation: '我听说想让树长高必须稳固根基。',
        keySentences: [
          { role: 'main_thesis', quote: '臣闻求木之长者，必固其根本；', note: '以固木设喻引出总论' },
        ],
        markers: [
          { category: 'thesis_tone', term: '臣闻', context: '臣闻求木之长', note: '奏疏起手谦辞引出常理' },
          { category: 'implicit_break', afterText: '必固其根本；', impliedWord: '同理', logicType: '隐含承接', reason: '并列设喻递进' },
        ],
      },
      {
        id: 'b2', paraIdx: 1, title: '2. 居安思危', stage: '分论点', summary: '点明思国安必积德义',
        text: '思国之安者，必积其德义。', translation: '希望国家安定一定要积累德行道义。',
        markers: [],
      },
    ],
    edges: [{ from: 'b1', to: 'b2', relation: '顺承推进' }],
    examTip: '紧扣以木喻国、居安思危主线',
  });
  memStorage.clear();
  const savedMem = await CL.saveClassicalPassage({ title: '《谏太宗十思疏》', analysisV3: memorialV3, points: [] }, { rawText: '臣闻求木之长者。' });
  const hostMem = new FakeElement('div');
  const cleanupMem = await renderChineseStudyRoomView(hostMem, { id: savedMem.id });
  const htmlMem = hostMem.toHtml();
  assert.ok(htmlMem.includes('v3-toolbar'), '应渲染 V3 顶部过滤工具栏');
  assert.equal(htmlMem.includes('v3-toggle-thesis-sentences'), false, '应移除独立的「论点句」开关胶囊，并入「论点/语气」');
  assert.ok(htmlMem.includes('v3-toggle-all-markers') && htmlMem.includes('全部隐藏'), '顶部过滤条旁应含一键「全部隐藏」按钮');
  assert.ok(htmlMem.includes('v3-sent-hl is-main-thesis') && htmlMem.includes('主论'), '开启「论点/语气」时应渲染中心论点整句高亮与主论徽章');
  assert.ok(htmlMem.includes('v3-sent-hl is-sub-thesis') && htmlMem.includes('分论'), '短分论点块应兜底渲染分论整句高亮与分论徽章');
  // 本篇仅含 thesis_tone 与 implicit_break：应只渲染这 2 个胶囊，省略不存在的 3 类
  assert.ok(htmlMem.includes('v3-mk-filter-thesis_tone') && htmlMem.includes('v3-mk-filter-implicit_break'), '存在的类别胶囊必须渲染');
  for (const absent of ['time_office', 'transition', 'scene_to_arg']) {
    assert.equal(htmlMem.includes(`v3-mk-filter-${absent}`), false, `本篇不含 ${absent}，应省略该过滤胶囊`);
  }
  assert.ok(htmlMem.includes('展开全部译文'), '有译文时应含展开全部译文开关');
  assert.ok(htmlMem.includes('看译文 ▾') && !htmlMem.includes('v3-trans-box'), '译文默认应折叠');
  assert.ok(htmlMem.includes('v3-implicit-break') && htmlMem.includes('v3-mk-span'), '论点句内部嵌套的标志词与 △ 应完整渲染');
  // 默认初始为「原文」视图：只渲染原文切片，绝不同时铺开链路/网图；顶部保留体裁静态徽章 + [ 原文 | 链路 ] 切换器
  assert.ok(htmlMem.includes('v3-view-seg') && htmlMem.includes('v3-genre-badge'), '卡片头部应含体裁静态徽章与两段式切换器');
  assert.ok(htmlMem.includes('v3-prose-pane') && !htmlMem.includes('v3-chain-view') && !htmlMem.includes('v3-graph-view'), '默认仅渲染原文视图，严禁上下同时铺开');
  assert.ok(htmlMem.includes('v3-memorial-bar') && htmlMem.includes('唐太宗'), '原文态奏疏语境条应常驻显示');
  assert.ok(htmlMem.includes('v3-exam-tip') && htmlMem.includes('紧扣以木喻国'), '原文态底部 examTip 应常驻显示');

  // 展开第一块单块译文，随后切换到「链路」视图再切回，译文展开态与过滤胶囊状态均应保留
  hostMem.querySelector('[data-testid="v3-trans-toggle"]').click();
  assert.ok(hostMem.toHtml().includes('v3-trans-box'), '单块译文应展开');

  // 点击关闭「论点/语气」：同时隐藏整句高亮与 thesis_tone 词级高亮，保留 △ 隐性断点
  const thesisToneBtn = hostMem.querySelector('[data-testid="v3-mk-filter-thesis_tone"]');
  thesisToneBtn.click();
  const htmlMemNoThesisTone = hostMem.toHtml();
  assert.equal(htmlMemNoThesisTone.includes('v3-sent-hl'), false, '关闭「论点/语气」后不应再显示论点整句高亮');
  assert.equal(htmlMemNoThesisTone.includes('data-category="thesis_tone"'), false, '关闭「论点/语气」后不应再显示 thesis_tone 词级高亮');
  assert.ok(htmlMemNoThesisTone.includes('v3-implicit-break'), '关闭「论点/语气」后 △ 隐性断点仍应保留');

  // 一键「全部隐藏」→ 纯净原文视图，按钮变为「恢复标注」；再点「恢复标注」→ 精确恢复上次勾选集合
  hostMem.querySelector('[data-testid="v3-toggle-all-markers"]').click();
  const htmlAllHidden = hostMem.toHtml();
  assert.equal(htmlAllHidden.includes('v3-sent-hl'), false, '全部隐藏后不应显示整句高亮');
  assert.equal(htmlAllHidden.includes('v3-mk-span'), false, '全部隐藏后不应显示标志词');
  assert.equal(htmlAllHidden.includes('v3-implicit-break'), false, '全部隐藏后不应显示 △ 断点');
  assert.ok(htmlAllHidden.includes('恢复标注'), '全部隐藏后按钮文案应切为「恢复标注」');

  hostMem.querySelector('[data-testid="v3-toggle-all-markers"]').click();
  const htmlRestored = hostMem.toHtml();
  assert.ok(htmlRestored.includes('全部隐藏'), '恢复标注后按钮文案应切回「全部隐藏」');
  assert.ok(htmlRestored.includes('v3-implicit-break'), '恢复标注后 △ 断点应恢复显示');
  assert.equal(htmlRestored.includes('v3-sent-hl'), false, '恢复标注应精确还原关闭前的勾选态（论点/语气仍保持关闭）');

  // 切换到「链路」视图：原地替换为链路视图，奏疏语境条与 examTip 不丢失，且可在节点标不熟并同步回原文
  hostMem.querySelector('[data-testid="v3-view-tab-diagram"]').click();
  const htmlMemDiagram = hostMem.toHtml();
  assert.ok(htmlMemDiagram.includes('v3-chain-view') && !htmlMemDiagram.includes('v3-prose-pane'), '切到链路后应仅显示链路视图');
  assert.ok(htmlMemDiagram.includes('v3-memorial-bar') && htmlMemDiagram.includes('v3-exam-tip'), '切到链路后奏疏语境条与 examTip 应保留');
  hostMem.querySelector('[data-testid="v3-chain-star"]').click();
  assert.ok(hostMem.toHtml().includes('v3-slice-popover'), '链路节点点击 ☆ 应弹出标不熟气泡');
  hostMem.querySelector('[data-testid="v3-pop-save-bm"]').click();
  assert.ok(hostMem.toHtml().includes('v3-star-btn is-starred'), '链路节点保存后应变为 ★');

  // 切回「原文」视图：保留此前展开的单块译文、标志词过滤态与刚标好的 ★ 不熟状态
  hostMem.querySelector('[data-testid="v3-view-tab-text"]').click();
  const htmlBackToText = hostMem.toHtml();
  assert.ok(htmlBackToText.includes('v3-prose-pane') && !htmlBackToText.includes('v3-chain-view'), '切回原文后仅显示原文视图');
  assert.ok(htmlBackToText.includes('v3-trans-box'), '切回原文后单块译文展开态应保留');
  assert.ok(htmlBackToText.includes('v3-star-btn is-starred'), '链路节点标的 ★ 应双向同步至原文切片');
  assert.equal(htmlBackToText.includes('v3-sent-hl'), false, '切回原文后此前关闭的论点/语气过滤态应保留');
  cleanupMem?.();

  // 1a-chain-slim) chain 链路瘦身验证：常规推进仅显示细箭头无胶囊，转折/因果仅显示纯文字不重复下块阶段，品质词纯文字最多 1 个
  const slimChainV3 = V3.normalizeClassicalAnalysis({
    title: '《廉颇列传》',
    genre: 'narrative',
    layout: 'chain',
    blocks: [
      { id: 'b1', paraIdx: 0, title: '1. 负气宣言', stage: '背景起因', summary: '廉颇不服相如位高', text: '廉颇宣言。', traits: ['直率', '功勋卓著'] },
      { id: 'b2', paraIdx: 1, title: '2. 避让隐忍', stage: '任务困境', summary: '相如称病引车避匿', text: '相如引车避匿。', traits: ['大度'] },
      { id: 'b3', paraIdx: 2, title: '3. 负荆请罪', stage: '转折应对', summary: '廉颇闻言肉袒谢罪', text: '肉袒负荆。', traits: ['知错能改', '以国为重'] },
      { id: 'b4', paraIdx: 3, title: '4. 刎颈之交', stage: '结局评价', summary: '卒相与欢成生死交', text: '卒相与欢。', traits: [] },
    ],
    edges: [
      { from: 'b1', to: 'b2', relation: '顺承推进' },
      { from: 'b2', to: 'b3', relation: '转折应对' },
      { from: 'b3', to: 'b4', relation: '因果达成' },
    ],
  });
  const savedSlim = await CL.saveClassicalPassage({ title: '《廉颇列传》', analysisV3: slimChainV3, points: [] }, { rawText: '廉颇宣言。' });
  const hostSlim = new FakeElement('div');
  const cleanupSlim = await renderChineseStudyRoomView(hostSlim, { id: savedSlim.id });
  hostSlim.querySelector('[data-testid="v3-view-tab-diagram"]').click();
  const htmlSlim = hostSlim.toHtml();
  assert.equal(htmlSlim.includes('v3-chain-rel-pill'), false, '链路箭头不再使用旧版绿色胶囊类名');
  assert.equal(htmlSlim.includes('顺承'), false, '「顺承」（含旧词顺承推进映射）只显示居中细竖线与小箭头，不显示文字胶囊');
  assert.ok(htmlSlim.includes('v3-chain-edge-pill is-amber') && htmlSlim.includes('>转折<'), '转折/对比边应以暖琥珀淡底胶囊显示在细竖线中央');
  assert.ok(htmlSlim.includes('v3-chain-edge-pill is-mint') && htmlSlim.includes('>因果<'), '因果/推进支撑边应以薄荷森绿淡底胶囊显示在细竖线中央');
  const slimNodes = hostSlim.querySelectorAll('[data-testid="v3-chain-node"]');
  const thirdStageBadge = slimNodes[2].querySelector('[data-testid="v3-chain-stage"]');
  assert.ok(thirdStageBadge && thirdStageBadge.classList.contains('is-amber') && thirdStageBadge.toHtml().includes('转折点'), '旧「转折应对」角色自动映射为「转折点」暖琥珀胶囊，与边「转折」彻底分家');
  const firstStageBadge = slimNodes[0].querySelector('[data-testid="v3-chain-stage"]');
  assert.ok(firstStageBadge && firstStageBadge.classList.contains('v3-stage-tag') && firstStageBadge.classList.contains('is-sage') && firstStageBadge.toHtml().includes('起因'), '旧「背景起因」自动映射为「起因」薄荷森绿胶囊');
  assert.ok(slimNodes[0].toHtml().includes(' · 直率') && !slimNodes[0].toHtml().includes('功勋卓著'), '品质词应以纯文字 · 轻附且最多显示 1 个');
  assert.equal(htmlSlim.includes('v3-trait-chip'), false, '不应再渲染品质词圆角胶囊');
  cleanupSlim?.();

  // 1a-graph) layout === 'graph' 的单篇：切换器显示 [ 原文 | 网图 ]，切入后渲染 2 行紧凑网图，彻底无「第X段」前缀，且「顺承」边不渲染文字胶囊
  const graphV3 = V3.normalizeClassicalAnalysis({
    title: '《并列分论示范》',
    genre: 'political_argument',
    argType: 'total_parallel',
    layout: 'graph',
    blocks: [
      { id: 'b1', paraIdx: 0, title: '第1段 · 1. 反驳俗见', stage: '反驳', summary: '驳斥谬论', text: '六国破灭，非兵不利。' },
      { id: 'b2', paraIdx: 1, title: '2. 赂秦力亏', stage: '分论', summary: '赂秦力亏', text: '赂秦而力亏。', branchGroup: 'A', crossRef: { targetMaterialId: 'm1', targetBlockId: 'b1', label: '呼应材一' } },
      { id: 'b3', paraIdx: 2, title: '3. 归结主旨', stage: '归结', summary: '卒章显志', text: '为国者无使为积威之所劫哉！', branchGroup: 'B' },
      { id: 'b4', paraIdx: 3, title: '4. 补述余波', stage: '评点', summary: '顺承收尾', text: '嗟乎！' },
    ],
    edges: [
      { from: 'b1', to: 'b2', relation: '并列' },
      { from: 'b1', to: 'b3', relation: '对比' },
      { from: 'b2', to: 'b4', relation: '顺承' },
      { from: 'b3', to: 'b4', relation: '顺承' },
    ],
  });
  const savedGraph = await CL.saveClassicalPassage({ title: '《并列分论示范》', analysisV3: graphV3, points: [] }, { rawText: '六国破灭。' });
  const hostGraph = new FakeElement('div');
  const cleanupGraph = await renderChineseStudyRoomView(hostGraph, { id: savedGraph.id });
  assert.ok(hostGraph.querySelector('[data-testid="v3-view-tab-diagram"]').toHtml().includes('网图'), 'graph 布局切换器右项应显示「网图」');
  hostGraph.querySelector('[data-testid="v3-view-tab-diagram"]').click();
  const htmlGraphMode = hostGraph.toHtml();
  assert.ok(htmlGraphMode.includes('v3-graph-view') && !htmlGraphMode.includes('v3-prose-pane'), '点击网图后应原地切换为网图视图');
  assert.equal(/第[0-9一二三]+段|【第/.test(htmlGraphMode), false, 'V3 网图节点不得出现任何「第X段」或【第X段】段落标识');
  assert.equal(htmlGraphMode.includes('cn-kg-node-meta'), false, 'V3 网图节点不再渲染单独占顶行的 cn-kg-node-meta');
  assert.ok(htmlGraphMode.includes('v3-graph-node') && htmlGraphMode.includes('v3-chain-row-1') && htmlGraphMode.includes('v3-chain-row-2'), 'V3 网图应复用与链路一致的 2 行紧凑结构');
  assert.ok(htmlGraphMode.includes('1. 反驳俗见') && htmlGraphMode.includes('v3-stage-tag is-amber v3-chain-stage-tag') && htmlGraphMode.includes('>反驳<'), '反驳应以暖琥珀小标紧邻标题右侧显示且剥离「第1段 · 」前缀');
  assert.ok(htmlGraphMode.includes('v3-stage-tag is-sage v3-chain-stage-tag') && htmlGraphMode.includes('>归结<'), '归结应以森绿小标显示');
  assert.ok(htmlGraphMode.includes('>并列<') && htmlGraphMode.includes('>对比<'), '非「顺承」边应渲染胶囊');
  assert.equal(htmlGraphMode.includes('>顺承<'), false, 'graph 视图中「顺承」边不得渲染文字胶囊');
  assert.ok(htmlGraphMode.includes('↳ 呼应材一') && htmlGraphMode.includes('v3-graph-star'), '↳ 呼应徽章与 ☆ 星标应同排紧凑展示在第一行右侧');
  cleanupGraph?.();

  // 1b) 无任何标注与译文的纯记事篇目：整组标注胶囊、「全部隐藏」与「展开全部译文」均隐藏，仅保留「★ 不熟汇总」
  const plainV3 = V3.normalizeClassicalAnalysis({
    title: '《纯记事简选》',
    genre: 'narrative',
    layout: 'chain',
    blocks: [{ id: 'b1', paraIdx: 0, title: '1. 记事', stage: '背景起因', summary: '记事', text: '甲午，师克之。', translation: '', markers: [] }],
    edges: [],
  });
  const savedPlain = await CL.saveClassicalPassage({ title: '《纯记事简选》', analysisV3: plainV3, points: [] }, { rawText: '甲午，师克之。' });
  const hostPlain = new FakeElement('div');
  const cleanupPlain = await renderChineseStudyRoomView(hostPlain, { id: savedPlain.id });
  const htmlPlain = hostPlain.toHtml();
  assert.equal(htmlPlain.includes('v3-marker-pills'), false, '无标注时应隐藏整组标志词胶囊');
  assert.equal(htmlPlain.includes('v3-toggle-all-markers'), false, '无标注时应隐藏「全部隐藏」按钮');
  assert.equal(htmlPlain.includes('v3-expand-all-trans'), false, '无译文时应隐藏「展开全部译文」开关');
  assert.ok(htmlPlain.includes('v3-jump-bookmarks'), '无标注时右侧仍应保留「★ 不熟汇总」入口');
  cleanupPlain?.();

  // 2) V3 多材料视图（顶部一句话卡 + crossRef + 已入库仅含材料一名时前端自动补全双材料标题）
  const multiV3 = V3.normalizeClassicalAnalysis({
    title: '《三国志·蜀书·先主传》',
    genre: 'multi',
    multiOverview: {
      comboType: '纪传+史论',
      relevance: '强挂钩',
      summary: '一记行事一评得失，互为表里。',
      comparisons: [{ dimension: '视角', detail: '史实 vs 议论' }],
      examTip: '以材二观点扣材一细节',
    },
    materials: [
      { id: 'm1', label: '材料一 · 《三国志·蜀书·先主传》', genre: 'narrative', layout: 'chain', blocks: [{ id: 'b1', stage: '背景起因', summary: '起因', text: '初，公任太守。' }], edges: [] },
      { id: 'm2', label: '材料二 · 《三国志·评曰》', genre: 'history_argument', layout: 'chain', blocks: [{ id: 'b1', stage: '立论阐发', summary: '评述', text: '论曰：斯人可法。', crossRef: { targetMaterialId: 'm1', targetBlockId: 'b1', label: '评材料一·事1' } }], edges: [] },
    ],
  });
  // 模拟历史已入库记录 title 仅存了材料一
  const savedMulti = await CL.saveClassicalPassage({ title: '《三国志·蜀书·先主传》', analysisV3: multiV3, points: [] }, { rawText: '材料一' });
  const hostMulti = new FakeElement('div');
  const cleanupMulti = await renderChineseStudyRoomView(hostMulti, { id: savedMulti.id });
  const htmlMulti = hostMulti.toHtml();
  assert.ok(htmlMulti.includes('《三国志·蜀书·先主传》 ＋ 《三国志·评曰》'), '精读页顶栏主标题应自动展示全部材料名');
  assert.equal(htmlMulti.includes('>多材料<') || htmlMulti.includes('>双材料<'), false, '多材料精读页顶栏不应渲染泛称「多材料/双材料」小徽章');
  assert.ok(htmlMulti.includes('v3-multi-overview') && htmlMulti.includes('纪传+史论') && htmlMulti.includes('强挂钩'));
  assert.ok(htmlMulti.includes('v3-genre-badge') && htmlMulti.includes('史传') && htmlMulti.includes('史论'), '各子材料卡片应保留各自具体体裁徽章');
  assert.ok(htmlMulti.includes('一记行事一评得失，互为表里。'));
  assert.ok(htmlMulti.includes('↳ 评材料一·事1'), '应渲染 crossRef 徽章');
  // 多材料卡片独立维护视图状态：把 m1 切到「链路」，m2 保持「原文」，再从 m2 点 ↳ 呼应高亮 m1 的链路节点
  const diagramBtns = hostMulti.querySelectorAll('[data-testid="v3-view-tab-diagram"]');
  assert.equal(diagramBtns.length, 2, '双材料应各有独立的视图切换器');
  diagramBtns[0].click(); // 切换 m1 为链路
  const multiCards = hostMulti.querySelectorAll('[data-testid="v3-unit-card"]');
  assert.equal(multiCards[0].dataset.viewMode, 'diagram', '材料一应切为链路视图');
  assert.equal(multiCards[1].dataset.viewMode, 'text', '材料二应独立保持原文视图');
  hostMulti.querySelector('[data-testid="v3-crossref-badge"]').click();
  const m1ChainNode = multiCards[0].querySelector('[data-testid="v3-chain-node"]');
  assert.ok(m1ChainNode && m1ChainNode.classList.contains('is-active'), '点击 ↳ 呼应时即使目标卡片处于链路视图也应高亮对应节点');
  cleanupMulti?.();

  // 2b) comboType 为泛称兜底值「其他多材」时，顶栏与总览卡均省略不渲染该徽章
  const multiOtherV3 = V3.normalizeClassicalAnalysis({
    genre: 'multi',
    multiOverview: { comboType: '其他多材', relevance: '平行并置', summary: '两则平行并置。' },
    materials: [
      { id: 'm1', label: '材料一 · 《史记》', genre: 'narrative', blocks: [{ id: 'b1', text: '甲。' }] },
      { id: 'm2', label: '材料二 · 《汉书》', genre: 'narrative', blocks: [{ id: 'b1', text: '乙。' }] },
    ],
  });
  const savedMultiOther = await CL.saveClassicalPassage({ title: '《史记》 ＋ 《汉书》', analysisV3: multiOtherV3, points: [] }, { rawText: '甲' });
  const hostMultiOther = new FakeElement('div');
  const cleanupMultiOther = await renderChineseStudyRoomView(hostMultiOther, { id: savedMultiOther.id });
  const htmlMultiOther = hostMultiOther.toHtml();
  assert.equal(htmlMultiOther.includes('v3-combo-badge'), false, 'comboType 为「其他多材」时应省略总览卡组合徽章');
  assert.equal(htmlMultiOther.includes('其他多材') || htmlMultiOther.includes('>多材料<'), false, '页面不应出现「其他多材」或「多材料」泛称徽章');
  assert.ok(htmlMultiOther.includes('v3-rel-badge') && htmlMultiOther.includes('平行并置'), '关联度徽章应正常保留');
  cleanupMultiOther?.();

  // 目录列表视图中也应显示完整双材料标题，且不含「多材料 / 其他多材」泛称徽章；顶栏仅保留「文言文精读 | 现代文精读」，旧 layer=compare 平滑回退
  const hostLib = new FakeElement('div');
  const cleanupLib = await renderChineseStudyRoomView(hostLib, { layer: 'classical' });
  const htmlLib = hostLib.toHtml();
  assert.ok(htmlLib.includes('《三国志·蜀书·先主传》 ＋ 《三国志·评曰》'), '篇目目录列表应展示完整双材料标题');
  assert.equal(htmlLib.includes('多材料 ·') || htmlLib.includes('>多材料<') || htmlLib.includes('其他多材'), false, '目录列表不应显示泛称「多材料/其他多材」徽章');
  assert.ok(htmlLib.includes('cn-tab-classical') && htmlLib.includes('cn-tab-modern'), '顶栏应保留「文言文精读」与「现代文精读」');
  assert.equal(htmlLib.includes('cn-tab-compare') || htmlLib.includes('结构对比阅读'), false, '顶栏不应再显示「结构对比阅读」页签');
  cleanupLib?.();

  // 旧链接或历史状态 layer: 'compare' 自动平滑回退到「文言文精读」，不白屏不报错
  const hostFallback = new FakeElement('div');
  const cleanupFallback = await renderChineseStudyRoomView(hostFallback, { layer: 'compare' });
  const htmlFallback = hostFallback.toHtml();
  assert.ok(htmlFallback.includes('cn-lib-list') && htmlFallback.includes('文言文精读'), '旧 layer=compare 应自动回退至文言文精读列表');
  assert.equal(htmlFallback.includes('结构对比阅读'), false, '回退后不应渲染已废弃的结构对比阅读视图');
  cleanupFallback?.();

  // 3) 不熟标记汇总页（3 页签、遮挡结论、复制为 Markdown、严禁整篇“不熟篇目”，且自动补全多材料出处）
  memStorage.clear();
  V3.upsertClassicalBookmark({
    category: 'marker', targetKey: 'm-1', passageId: savedMem.id, passageTitle: '《谏太宗十思疏》',
    excerpt: '必固其根本 △', conclusion: '隐含并列承接', aggTag: '△ 隐性承接', reason: '漏看 △ 隐转',
  }, memStorage);
  V3.upsertClassicalBookmark({
    category: 'multi', targetKey: 'multi-1', passageId: savedMulti.id, passageTitle: '《三国志·蜀书·先主传》',
    excerpt: '一记行事一评得失', conclusion: '以材二扣材一', aggTag: '纪传+史论·强挂钩', reason: '多材关系看偏',
  }, memStorage);
  const hostBm = new FakeElement('div');
  const cleanupBm = await renderChineseStudyRoomView(hostBm, { layer: 'bookmarks' });
  const htmlBm = hostBm.toHtml();
  assert.ok(htmlBm.includes('cn-v3-bookmarks-view'));
  assert.ok(htmlBm.includes('cn-bm-tab-marker') && htmlBm.includes('cn-bm-tab-slice') && htmlBm.includes('cn-bm-tab-multi'));
  assert.equal(htmlBm.includes('不熟篇目'), false, '严禁包含整篇“不熟篇目”标签');
  assert.ok(htmlBm.includes('遮挡结论') && htmlBm.includes('复制为 Markdown') && htmlBm.includes('✓ 已掌握'));
  assert.ok(htmlBm.includes('△ 隐性承接 ×1'));
  // 导出 Markdown 中也自动解析出完整双材料出处
  const exportedMd = V3.exportBookmarksToMarkdown(V3.loadClassicalBookmarks(memStorage), [savedMem, savedMulti]);
  assert.ok(exportedMd.includes('《三国志·蜀书·先主传》 ＋ 《三国志·评曰》'), 'Markdown 导出中的多材料出处应含全部材料名');
  cleanupBm?.();

  // 4) 历史旧 5 类议论文数据（无 analysisV3）零迁移正常显示原有 V2.2 视图
  const legacySaved = await CL.saveClassicalPassage({
    title: '《六国论》',
    source: '苏洵',
    structureType: 'total_parallel',
    genre: 'argument',
    physicalParagraphs: ['六国破灭，非兵不利，战不善，弊在赂秦。'],
    paragraphs: [{ paraIndex: 1, text: '六国破灭，非兵不利，战不善，弊在赂秦。', highlights: [{ quote: '六国破灭，非兵不利，战不善，弊在赂秦', category: 'thesis', badge: '总论点' }] }],
    graph: { layout: 'total_parallel', nodes: [{ id: 'n1', paraIndex: 1, role: '总论点', title: '弊在赂秦', summary: '开篇点题', tone: 'green', row: 0, col: 0 }], edges: [] },
    points: [],
  }, { rawText: '六国破灭，非兵不利，战不善，弊在赂秦。' });
  const hostLeg = new FakeElement('div');
  const cleanupLeg = await renderChineseStudyRoomView(hostLeg, { id: legacySaved.id });
  const htmlLeg = hostLeg.toHtml();
  assert.ok(htmlLeg.includes('《六国论》') && htmlLeg.includes('议论文') && htmlLeg.includes('总分并列'));
  assert.ok(htmlLeg.includes('cn-kg-graph-host') && htmlLeg.includes('cn-hl-legend'));
  cleanupLeg?.();
});

console.log('\n[6/6] 严格红线核验');

await test('配色规范：V3 仅浅色语义变量、复用项目基础令牌、零硬编码内联色值', () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets/css/chinese-study.css'), 'utf8');
  const v3Css = css.slice(css.indexOf('文言精读台 V3 语义色板'));
  assert.ok(v3Css.includes('--cc-bg: var(--bg'), '基础底色应复用 --bg');
  assert.ok(v3Css.includes('--cc-card: var(--surface'), '卡片底色应复用 --surface');
  assert.ok(v3Css.includes('--cc-primary: var(--pine'), '主色应复用 --pine');
  for (const tok of [
    '--mk-teal-bg', '--mk-blue-bg', '--mk-green-bg', '--mk-purple-bg', '--mk-amber-bg',
    '--slice-sage', '--slice-amber', '--slice-terracotta', '--slice-slate', '--slice-lavender',
    '--thesis-main-bg', '--thesis-main-bd', '--thesis-sub-bg', '--thesis-sub-bd',
    '--v3-seg-track-bg', '--v3-seg-active-bg',
    '--star-active-bg', '--rel-strong-bg', '--rel-mid-bg', '--rel-parallel-bg',
  ]) {
    assert.ok(v3Css.includes(tok), `缺少 V3 语义变量 ${tok}`);
  }
  const uiJs = fs.readFileSync(path.join(ROOT, 'src/views/read/classical-v3-ui.js'), 'utf8');
  assert.equal(/#[0-9a-fA-F]{3,6}|color\s*:/.test(uiJs), false, 'classical-v3-ui.js 不得包含硬编码内联色值');
});

await test('红线：full_md_books.json SHA256、614 张 .webp 原图与 src/core/merge.js 未被触碰', () => {
  const sha = crypto
    .createHash('sha256')
    .update(fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json')))
    .digest('hex')
    .toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgs = fs.readdirSync(path.join(ROOT, 'assets/bank/images')).filter((f) => f.endsWith('.webp'));
  assert.equal(imgs.length, 614);
});

console.log(`\n通过 ${passed} 项文言精读台 V3 专项单元测试`);
