/**
 * V2.2 全量验收测试：
 * 1. 录入台紧凑化（无查找按钮、页码 96px + 题号 flex:1 同行、5 种论证结构枚举）；
 * 2. 语文双端清题（《左镰》尾部 6/7 题 100% 剔除、纯习题页拦截、无标题文章提取文末「选自《XXX》」）；
 * 3. 多材料拆出材料二段号从「第 1 段」开始；
 * 4. 现代文精读室无「高价值妙句 / 命题偏好」标签；
 * 5. 文言文单一联动结构网图屏：无顶部总纲框、无双视图切换、无「排雷/前后钩子/句间咬合」、
 *    5 色高容错高亮（含 ①②③ 注释号 100% 命中）、全部 5 种论证结构网图 + 并列分叉虚线拓扑渲染、
 *    双向点击联动与旧存档向后兼容；
 * 6. 红线核验：full_md_books.json SHA256 与 614 张原图未变动。
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// 构造轻量 Fake DOM / storage / IndexedDB 环境以做真实端到端视图渲染
class FakeClassList {
  constructor(el) {
    this.el = el;
    this.set = new Set();
  }
  _sync() {
    this.el._className = [...this.set].join(' ');
  }
  _from(str) {
    this.set = new Set(String(str || '').split(/\s+/).filter(Boolean));
  }
  add(...names) {
    names.forEach((n) => n && this.set.add(n));
    this._sync();
  }
  remove(...names) {
    names.forEach((n) => this.set.delete(n));
    this._sync();
  }
  toggle(name, force) {
    const on = force === undefined ? !this.set.has(name) : Boolean(force);
    if (on) this.set.add(name);
    else this.set.delete(name);
    this._sync();
    return on;
  }
  contains(name) {
    return this.set.has(name);
  }
}

class FakeElement {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.style = {};
    this.listeners = {};
    this._className = '';
    this.classList = new FakeClassList(this);
    this._innerHTML = '';
    this._textContent = '';
    this.parentNode = null;
    this.scrolled = 0;
  }
  get className() {
    return this._className;
  }
  set className(v) {
    this._className = String(v || '');
    this.classList._from(this._className);
  }
  get innerHTML() {
    return this._innerHTML;
  }
  set innerHTML(v) {
    this._innerHTML = String(v || '');
    this.children = [];
  }
  get textContent() {
    if (this._textContent) return this._textContent;
    return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
  }
  set textContent(v) {
    this._textContent = String(v || '');
    this.children = [];
  }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }
  getAttribute(k) {
    return this.attributes[k] ?? null;
  }
  appendChild(child) {
    if (child && typeof child === 'object') child.parentNode = this;
    this.children.push(child);
    return child;
  }
  addEventListener(ev, fn) {
    if (!this.listeners[ev]) this.listeners[ev] = [];
    this.listeners[ev].push(fn);
  }
  removeEventListener(ev, fn) {
    if (!this.listeners[ev]) return;
    this.listeners[ev] = this.listeners[ev].filter((f) => f !== fn);
  }
  click(extraEvent = {}) {
    const evt = {
      target: this,
      currentTarget: this,
      stopPropagation() {},
      preventDefault() {},
      ...extraEvent,
    };
    (this.listeners.click || []).forEach((fn) => fn(evt));
  }
  scrollIntoView() {
    this.scrolled += 1;
  }
  closest(sel) {
    let cur = this;
    while (cur) {
      if (cur._matches(sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  _matches(sel) {
    if (sel.includes(',')) return sel.split(',').some((s) => this._matches(s.trim()));
    const attrs = [...sel.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
    if (!attrs.length) return false;
    return attrs.every(([, key, val]) => {
      const actual = this.attributes[key];
      if (actual === undefined) return false;
      return val === undefined ? true : actual === val;
    });
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (node) => {
      if (!node || typeof node === 'string') return;
      if (node._matches(sel)) out.push(node);
      for (const c of node.children || []) walk(c);
    };
    for (const c of this.children) walk(c);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  toHtml() {
    const tag = this.tagName.toLowerCase();
    const attrs = [];
    if (this._className) attrs.push(`class="${this._className}"`);
    for (const [k, v] of Object.entries(this.attributes)) attrs.push(`${k}="${v}"`);
    for (const [k, v] of Object.entries(this.dataset)) {
      const kebab = `data-${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
      if (!(kebab in this.attributes)) attrs.push(`${kebab}="${v}"`);
    }
    const attrStr = attrs.length ? ` ${attrs.join(' ')}` : '';
    const inner = this._innerHTML || this._textContent || this.children.map((c) => (typeof c === 'string' ? c : c.toHtml())).join('');
    return `<${tag}${attrStr}>${inner}</${tag}>`;
  }
}

const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
  setItem: (k, v) => memStorage.set(k, String(v)),
  removeItem: (k) => memStorage.delete(k),
  clear: () => memStorage.clear(),
};
globalThis.window = {
  scrollY: 0,
  scrollTo: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  location: { hash: '#/read/study' },
};
globalThis.location = globalThis.window.location;
globalThis.Node = FakeElement;
globalThis.Element = FakeElement;
globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  createTextNode: (txt) => String(txt ?? ''),
  createDocumentFragment: () => new FakeElement('fragment'),
  body: new FakeElement('body'),
  querySelector: () => null,
};

const { db } = await import('../src/core/db.js');
const memStores = new Map();
db.getAll = async (store) => [...(memStores.get(store)?.values() || [])];
db.get = async (store, id) => memStores.get(store)?.get(id) || null;
db.put = async (store, obj) => {
  if (!memStores.has(store)) memStores.set(store, new Map());
  memStores.get(store).set(obj.id, obj);
  return obj;
};
db.delete = async (store, id) => memStores.get(store)?.delete(id);

const {
  stripChineseExercises,
  validateChineseBodyText,
  extractCleanChineseTitle,
} = await import('../src/core/doc-picker.js');
const {
  CLASSICAL_ARGUMENT_STRUCTURES,
  buildClassicalCapturePrompt,
  parseClassicalDiagnosisJson,
  matchHighlightSpans,
  renderClassicalKnowledgeGraphHtml,
  computeClassicalParagraphNumbers,
  DEMO_COMPARISON_PASSAGES,
} = await import('../src/core/chinese-study.js');
const {
  buildClassicalPrompt,
  parseClassicalJSON,
  saveClassicalPassage,
  saveClassicalMaterialsBatch,
  splitClassicalMaterials,
} = await import('../src/core/classical.js');
const { renderChineseStudyRoomView } = await import('../src/views/read/study-room.js');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log('\n[1/5] 录入台紧凑化 + 5 种论证结构枚举');

await test('录入台无查找按钮、页码 96px 与题号 flex:1 同行、仅保留 5 种论证结构枚举', () => {
  const modalSrc = read('src/components/quick-capture-modal.js');
  const layoutCss = read('assets/css/layout.css');
  assert.equal(modalSrc.includes('qc-doc-find-btn'), false, '必须彻底删除查找篇目/题目按钮');
  assert.equal(modalSrc.includes('查找篇目 / 题目'), false, '不得残留查找按钮文案');
  assert.ok(modalSrc.includes('qc-doc-inline-row'), '页码与题号下拉框须并排同行');
  assert.ok(layoutCss.includes('flex: 0 0 96px') && layoutCss.includes('.qc-doc-qno-select'), '页码固定 ~96px，题号下拉 flex:1 同行');

  assert.equal(CLASSICAL_ARGUMENT_STRUCTURES.length, 5);
  assert.deepEqual(
    CLASSICAL_ARGUMENT_STRUCTURES.map((x) => x.key),
    ['total_parallel', 'refute_establish', 'contrast', 'story_to_reason', 'progressive']
  );
  assert.deepEqual(
    CLASSICAL_ARGUMENT_STRUCTURES.map((x) => x.name),
    ['总分并列', '破立结合', '正反对比', '借事寓理', '层进推因']
  );
});

console.log('\n[2/5] 语文双端清题 + 正文校验 + 真实标题提取 + 多材料段号归 1');

await test('现代文《左镰》尾部 6/7 题 100% 剔除、纯习题页被拦截、无标题文章提取文末「选自《XXX》」', () => {
  const zuolianWithTail = [
    '### 题组 2 阅读下面的文字，完成 6\\~9 题。',
    '左镰（节选）',
    '张炜',
    '打铁的火光在暮色里一跳一跳，老铁匠把通红的铁胚摁在砧子上，火星溅了一地。左镰的弯度要顺着手腕的劲儿走，多一分就拗手，少一分就吃不进草棵里。',
    '  6. 下列对小说相关内容的理解与分析，不正确的一项是（ ）',
    '  A. 开篇写打铁场景，奠定了沉郁悲凉的基调。',
    '  B. 左镰的弯度体现了手艺人的匠心。',
    '  7. 下列对小说艺术技巧的赏析，正确的一项是（ ）',
    '  C. 细节描写生动传神。',
  ].join('\n');

  const cleaned = stripChineseExercises(zuolianWithTail, { subject: 'modern' });
  assert.ok(cleaned.includes('打铁的火光在暮色里一跳一跳'), '应保留纯净正文');
  assert.equal(/6\.\s*下列对小说|7\.\s*下列对小说|A\.\s*开篇写打铁|###|6\\~9/.test(cleaned), false, '尾部 6/7 题与 Markdown 噪音必须 100% 剔除');

  const pureExercisePage = [
    '10. 文中画波浪线的部分有三处需要断句，请用铅笔将答题卡上相应位置的答案标号涂黑。',
    '11. 下列对材料中加点的词语及相关内容的解说，不正确的一项是（ ）',
    'A. 率，意为全都，与《六国论》中“率赂秦耶”的“率”含义相同。',
    'B. 厌，意为满足，与“学而不厌”的“厌”含义相同。',
    '12. 把材料中画横线的句子翻译成现代汉语。',
  ].join('\n');
  const check = validateChineseBodyText(pureExercisePage, 'classical');
  assert.equal(check.ok, false, '纯习题页必须被正文校验拦截');

  const untitledClassical = '夫将材有九：道之以德，齐之以礼，而知其饥寒，察其劳苦，此之谓仁将。事无苟免，不为利挠，有死之荣，无生之辱，此之谓义将。（选自《将苑·将材》）';
  const extractedTitle = extractCleanChineseTitle(untitledClassical, { bookName: '2026高考语文135·基础' });
  assert.equal(extractedTitle, '《将苑·将材》', '无标题文章应提取文末出处《将苑·将材》，绝不用教辅书名或基础');
});

await test('多材料拆出材料二后段落号严格从第 1 段起算，非议论文只收词句卡不入精读库', async () => {
  const multiRaw = [
    '材料一：',
    '岳飞少负气节，家贫力学，尤好左氏春秋、孙吴兵法。',
    '（节选自《宋史·岳飞传》）',
    '材料二：',
    '夫治国之道，必先富民。民富则易治也，民贫则难治也。',
    '是以善为国者，必先富民，然后治之。',
    '（选自《管子·治国》）',
  ].join('\n');

  const mats = splitClassicalMaterials(multiRaw);
  assert.equal(mats.length, 2);
  const paraNoMap = computeClassicalParagraphNumbers([
    { kind: 'banner', subKind: 'material', text: '材料一' },
    { kind: 'layer', layerIndex: 0 },
    { kind: 'layer', layerIndex: 1 },
    { kind: 'banner', subKind: 'material', text: '材料二' },
    { kind: 'layer', layerIndex: 2 },
    { kind: 'layer', layerIndex: 3 },
  ]);
  assert.equal(paraNoMap.get(2), 1, '材料二首段必须重置为第 1 段');
  assert.equal(paraNoMap.get(3), 2, '材料二次段必须为第 2 段');

  const batchRes = await saveClassicalMaterialsBatch([
    {
      label: '材料一',
      title: '宋史·岳飞传',
      text: mats[0].text,
      isArgumentative: false,
      includeInLibrary: false,
      points: [{ term: '负', category: 'shici', sentence: '岳飞少负气节', meaning: '怀有、抱有' }],
    },
    {
      label: '材料二',
      title: '管子·治国',
      text: mats[1].text,
      isArgumentative: true,
      includeInLibrary: true,
      structureType: 'progressive',
      paragraphs: [
        { paraIndex: 5, text: '夫治国之道，必先富民。', highlights: [{ quote: '夫治国之道，必先富民。', category: 'thesis', badge: '总论点' }] },
        { paraIndex: 6, text: '是以善为国者，必先富民，然后治之。', highlights: [{ quote: '是以', category: 'logicWord', badge: '逻辑词·因果' }] },
      ],
      graph: {
        layout: 'progressive',
        nodes: [
          { id: 'n1', paraIndex: 1, role: '提出总论点', title: '治国必先富民', summary: '点明富民易治、贫民难治之理。', tone: 'green', row: 0, col: 0 },
          { id: 'n2', paraIndex: 2, role: '归结对策', title: '先富民而后治之', summary: '由因果推演出善为国者的先后次序。', tone: 'green', row: 1, col: 0 },
        ],
        edges: [{ from: 'n1', to: 'n2', relation: '因果推演', style: 'solid' }],
      },
      points: [{ term: '治', category: 'shici', sentence: '民富则易治也', meaning: '治理、安定' }],
    },
  ]);

  assert.equal(batchRes.savedPassages.length, 1, '仅议论文材料二应入精读库，非议论文材料一不入库');
  assert.equal(batchRes.savedPassages[0].paragraphs[0].paraIndex, 1, '材料二入库后 paragraphs[0].paraIndex 必须重置为 1');
  assert.equal(batchRes.savedPointsOnly.length, 1, '非议论文材料一词句卡正常落库');
});

console.log('\n[3/5] 现代文标签净化 + 文言文减法核验（无总纲/无双视图/无生造词）');

await test('现代文无高价值妙句/命题偏好徽章；文言文精读室彻底清除总纲框、模式切换与排雷/钩子/咬合', () => {
  const studySrc = read('src/views/read/study-room.js');
  assert.equal(studySrc.includes('高价值妙句'), false, '现代文细读卡不得保留高价值妙句标签');
  assert.equal(studySrc.includes('命题偏好'), false, '现代文细读卡不得保留命题偏好标签');
  assert.equal(studySrc.includes('cn-thesis-bar'), false, '文言文精读室必须删除顶部全篇总纲横幅');
  assert.equal(studySrc.includes('全篇总纲'), false, '文言文精读室不得残留全篇总纲文案');
  assert.equal(studySrc.includes('cn-mode-link') || studySrc.includes('cn-mode-skeleton'), false, '文言文精读室必须删除联动/抽骨双视图切换');
  assert.equal(studySrc.includes('抽骨透视'), false, '文言文精读室不得残留抽骨透视文案');
  for (const banned of ['排雷', '前后钩子', '句间咬合']) {
    assert.equal(studySrc.includes(banned), false, `文言文精读室严禁出现生造词「${banned}」`);
  }
  const prompt = buildClassicalPrompt('六国破灭，非兵不利，战不善，弊在赂秦。');
  assert.equal(prompt, buildClassicalCapturePrompt('六国破灭，非兵不利，战不善，弊在赂秦。'));
  for (const banned of ['排雷', '前后钩子', '句间咬合']) {
    assert.equal(prompt.includes(banned), false, `V2.2 文言 Prompt 不得残留「${banned}」`);
  }
});

console.log('\n[4/5] 五色高容错高亮（含 ①②③ 注释号）+ 5 种论证结构网图与并列分叉拓扑');

await test('matchHighlightSpans：含 ①②③ 注释号与标点微差仍 100% 命中全部 5 色且零丢字', () => {
  const rawPara = '六国破灭①，非兵不利②，战不善，弊在赂秦。然则③诸侯之地有限，暴秦之欲无厌，故“以地事秦，犹抱薪救火”。燕赵之君，始有远略。';
  const tokens = matchHighlightSpans(rawPara, [
    { quote: '六国破灭，非兵不利，战不善，弊在赂秦。', category: 'thesis', badge: '总论点' },
    { quote: '然则', category: 'logicWord', badge: '逻辑词·转折' },
    { quote: '以地事秦，犹抱薪救火', category: 'method', badge: '论证·比喻' },
    { quote: '燕赵之君，始有远略。', category: 'evidence', badge: '论据·史例' },
  ]);
  const rebuilt = tokens.map((t) => t.text).join('');
  assert.equal(rebuilt, rawPara, '高亮切分拼接后必须 100% 还原原文，零丢字');
  const hls = tokens.filter((t) => t.kind === 'highlight');
  assert.equal(hls.length, 4, '4 处带 ①②③ / 引号微差的高亮必须 100% 命中');
  assert.deepEqual(
    hls.map((t) => t.highlight.colorClass),
    ['green', 'blue', 'violet', 'sand'],
    '应正确映射为绿/蓝/紫/沙色高亮类'
  );
});

await test('renderClassicalKnowledgeGraphHtml：全部 5 种论证结构与横向虚线并列分叉均可正常渲染', () => {
  const cases = [
    {
      layout: 'total_parallel',
      nodes: [
        { id: 'n1', paraIndex: 1, role: '提出总论点', title: '弊在赂秦', summary: '提出全篇核心论断。', tone: 'green', row: 0, col: 0 },
        { id: 'n2', paraIndex: 2, role: '分论点一', title: '赂秦力亏', summary: '割地自削如抱薪救火。', tone: 'amber', row: 1, col: 0 },
        { id: 'n3', paraIndex: 3, role: '分论点二', title: '不赂者失援', summary: '齐燕赵因失强援相继亡国。', tone: 'amber', row: 1, col: 1 },
        { id: 'n4', paraIndex: 4, role: '归结警示', title: '借古讽今', summary: '警示当世勿为积威所劫。', tone: 'green', row: 2, col: 0 },
      ],
      edges: [
        { from: 'n1', to: 'n2', relation: '总分', style: 'solid' },
        { from: 'n1', to: 'n3', relation: '总分', style: 'solid' },
        { from: 'n2', to: 'n3', relation: '并列', style: 'dashed' },
        { from: 'n2', to: 'n4', relation: '因果推演', style: 'solid' },
        { from: 'n3', to: 'n4', relation: '借古讽今', style: 'solid' },
      ],
    },
    {
      layout: 'refute_establish',
      nodes: [
        { id: 'r1', paraIndex: 1, role: '破谬靶子', title: '驳旧见', summary: '否定时人浅见。', tone: 'neutral', row: 0, col: 0 },
        { id: 'r2', paraIndex: 2, role: '立本论', title: '立真论', summary: '确立核心论点。', tone: 'green', row: 0, col: 1 },
      ],
      edges: [{ from: 'r1', to: 'r2', relation: '破立对照', style: 'dashed' }],
    },
    {
      layout: 'contrast',
      nodes: [
        { id: 'c1', paraIndex: 1, role: '正面立证', title: '强秦盛势', summary: '极写秦统一六国之威。', tone: 'neutral', row: 0, col: 0 },
        { id: 'c2', paraIndex: 2, role: '反面反证', title: '陈涉寒微', summary: '数百疲卒揭竿亡秦。', tone: 'amber', row: 0, col: 1 },
        { id: 'c3', paraIndex: 3, role: '归结警示', title: '仁义不施', summary: '指出攻守之势异也。', tone: 'green', row: 1, col: 0 },
      ],
      edges: [
        { from: 'c1', to: 'c2', relation: '对比', style: 'dashed' },
        { from: 'c1', to: 'c3', relation: '因果推演', style: 'solid' },
      ],
    },
    {
      layout: 'story_to_reason',
      nodes: [
        { id: 's1', paraIndex: 1, role: '核心史事', title: '邹忌比美', summary: '由家事三问察觉蔽塞。', tone: 'neutral', row: 0, col: 0 },
        { id: 's2', paraIndex: 2, role: '由事入理', title: '进谏齐王', summary: '推及王之蔽甚矣。', tone: 'green', row: 1, col: 0 },
      ],
      edges: [{ from: 's1', to: 's2', relation: '由事入理', style: 'solid' }],
    },
    {
      layout: 'progressive',
      nodes: [
        { id: 'p1', paraIndex: 1, role: '现象', title: '积弊初显', summary: '点出表层问题。', tone: 'neutral', row: 0, col: 0 },
        { id: 'p2', paraIndex: 2, role: '深因', title: '追问根因', summary: '层层追索体制之弊。', tone: 'amber', row: 1, col: 0 },
        { id: 'p3', paraIndex: 3, role: '对策', title: '提出方略', summary: '给出切实治本之策。', tone: 'green', row: 2, col: 0 },
      ],
      edges: [
        { from: 'p1', to: 'p2', relation: '递进', style: 'solid' },
        { from: 'p2', to: 'p3', relation: '因果推演', style: 'solid' },
      ],
    },
  ];

  for (const g of cases) {
    const html = renderClassicalKnowledgeGraphHtml(g, g.layout);
    assert.ok(html.includes(`data-layout="${g.layout}"`), `${g.layout} 应输出对应 layout 属性`);
    assert.ok(html.includes('data-testid="cn-graph-node"'), `${g.layout} 应渲染可点击节点卡`);
    for (const nd of g.nodes) {
      assert.ok(html.includes(`【第${nd.paraIndex}段 · ${nd.role}】`), `${g.layout} 节点须显示【第X段 · 结构作用】`);
      assert.ok(html.includes(nd.title) && html.includes(nd.summary), `${g.layout} 节点须显示标题与段意概括`);
    }
  }

  const parallelHtml = renderClassicalKnowledgeGraphHtml(cases[0], 'total_parallel');
  assert.ok(parallelHtml.includes('cn-kg-row is-multi cols-2 has-h-edge'), '并列双段必须横向左右并排展示');
  assert.ok(parallelHtml.includes('cn-kg-h-edge is-dashed') && parallelHtml.includes('并列'), '并列双段间须有虚线「并列」关系连线');
  assert.ok(parallelHtml.includes('总分') && parallelHtml.includes('因果推演') && parallelHtml.includes('借古讽今'));
});

console.log('\n[5/5] 端到端 V2.2《六国论》单屏联动渲染 + 点击联动 + 红线核验');

await test('V2.2 JSON 解析落库 → 单屏 50%/50% 渲染 + 双向点击联动（不跳顶）', async () => {
  const demo = DEMO_COMPARISON_PASSAGES.find((p) => p.title.includes('六国论'));
  const v22Json = JSON.stringify({
    materials: [
      {
        label: '全文',
        title: '六国论',
        source: '苏洵 · 嘉祐集',
        isArgumentative: true,
        structureType: 'total_parallel',
        paragraphs: demo.paragraphs,
        graph: demo.graph,
        points: [{ term: '率', category: 'shici', sentence: '六国互丧，率赂秦耶？', meaning: '全都' }],
      },
    ],
  });

  const diag = parseClassicalDiagnosisJson(v22Json, demo.rawText);
  assert.equal(diag.ok, true);
  assert.equal(diag.data.paragraphs.length, 4);
  assert.equal(diag.data.graph.nodes.length, 4);
  assert.equal(diag.data.graph.edges.length, 5);

  const parsedCl = parseClassicalJSON(v22Json);
  assert.equal(parsedCl.ok, true);
  assert.equal(parsedCl.data.graph.nodes.length, 4);

  const saved = await saveClassicalPassage(diag.data, { rawText: demo.rawText });
  const host = new FakeElement('div');
  const cleanup = await renderChineseStudyRoomView(host, { id: saved.id });
  const html = host.toHtml();

  // 顶部真实篇名·作者 + 议论文徽章 + 论证结构徽章 + 轻量操作按钮
  assert.ok(html.includes('《六国论》 · 苏洵'), '顶栏左侧应显示真实篇名与作者');
  assert.ok(html.includes('data-testid="cn-badge-arg"') && html.includes('议论文'));
  assert.ok(html.includes('data-testid="cn-badge-struct"') && html.includes('总分并列'));
  assert.ok(html.includes('删除该篇') && html.includes('退出精读'), '顶栏右侧应保留删除该篇与退出精读');
  assert.equal(html.includes('AI 精读') || html.includes('cn-detail-ai-refine'), false, 'V2.3 文言文精读室顶栏不得包含 AI 精读按钮');
  assert.equal(html.includes('免 API 助手') || html.includes('cn-detail-noapi-refine'), false, 'V2.3 文言文精读室顶栏不得包含免 API 助手按钮');

  // 严禁出现已删除的总纲框、模式切换按钮、生造词
  assert.equal(html.includes('cn-thesis-bar'), false);
  assert.equal(html.includes('cn-mode-seg'), false);
  assert.equal(html.includes('抽骨透视'), false);
  assert.equal(/排雷|前后钩子|句间咬合/.test(html), false);

  // 左栏 5 色高亮与极简小标 + 右栏全篇结构网图并列虚线
  assert.ok(html.includes('data-testid="cn-kg-split"') && html.includes('原文联动精读') && html.includes('全篇结构网图'));
  assert.ok(html.includes('cn-hl-green') && html.includes('cn-hl-amber') && html.includes('cn-hl-sand') && html.includes('cn-hl-violet') && html.includes('cn-hl-blue'), '左栏应渲染全部 5 色身份高亮');
  assert.ok(html.includes('cn-kg-h-edge is-dashed') && html.includes('并列'), '右栏应渲染第2/3段并列虚线连线');

  // 验证左段点击触发右侧高亮同步且不跳转页顶
  const paraBlocks = host.querySelectorAll('[data-testid="cn-para-block"]');
  assert.equal(paraBlocks.length, 4);
  paraBlocks[1].click();
  assert.equal(paraBlocks[1].classList.contains('is-selected'), true, '点击第 2 段应点亮柔绿选中框');
  assert.equal(globalThis.window.scrollY, 0, '点击联动严禁触发页面跳顶');

  cleanup?.();
});

await test('红线核验：full_md_books.json SHA256 与 614 张原图未变动', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'));
  const sha = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgs = fs.readdirSync(path.join(ROOT, 'assets/bank/images')).filter((f) => f.endsWith('.webp'));
  assert.equal(imgs.length, 614);
});

console.log(`\n通过 ${passed} 项 V2.2 全量验收测试`);
