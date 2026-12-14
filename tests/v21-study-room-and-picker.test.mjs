/**
 * V2.1 验收测试：录入台紧凑化 + 语文双端清题与真实标题 + 5 大论证结构深度引擎 + 《六国论》双视图精准复刻
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  CLASSICAL_ARGUMENT_STRUCTURES,
  normalizeClassicalStructureType,
  getClassicalStructureMeta,
} from '../src/core/taxonomy-dictionary.js';
import {
  stripChineseExercises,
  validateChineseBodyText,
  extractCleanChineseTitle,
  extractChineseEntryPayload,
  extractChineseRangeCleanText,
  listEntriesInRange,
} from '../src/core/doc-picker.js';
import {
  CLASSICAL_CLICHE_BLACKLIST,
  buildClassicalPrompt,
  parseClassicalJSON,
  normalizeClassicalLayersV21,
  splitClassicalMaterials,
  saveClassicalPassage,
  saveClassicalMaterialsBatch,
} from '../src/core/classical.js';
import {
  CLASSICAL_STRUCTURE_MODELS,
  DEMO_COMPARISON_PASSAGES,
  buildClassicalCapturePrompt,
  parseClassicalDiagnosisJson,
  matchHighlightSpans,
  renderClassicalDiagramHtml,
  buildClassicalArgumentFlow,
  computeClassicalParagraphNumbers,
} from '../src/core/chinese-study.js';
import { db } from '../src/core/db.js';
import { renderChineseStudyRoomView } from '../src/views/read/study-room.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const BOOKS = JSON.parse(read('assets/bank/full_md_books.json'));
const cnBook = BOOKS.find((b) => b.subject === 'chinese');

/* ---------- 轻量假 DOM / IndexedDB 环境，支持端到端渲染 study-room ---------- */
class FakeClassList {
  constructor(el) { this.el = el; this._set = new Set(); }
  add(...cs) { cs.forEach((c) => c && this._set.add(c)); this.el.className = [...this._set].join(' '); }
  remove(...cs) { cs.forEach((c) => this._set.delete(c)); this.el.className = [...this._set].join(' '); }
  toggle(c, force) {
    const on = force === undefined ? !this._set.has(c) : Boolean(force);
    if (on) this._set.add(c); else this._set.delete(c);
    this.el.className = [...this._set].join(' ');
    return on;
  }
  contains(c) { return this._set.has(c); }
}

class FakeElement {
  constructor(tag = 'div') {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
    this.listeners = new Map();
    this._className = '';
    this.classList = new FakeClassList(this);
    this._innerHTML = '';
    this._textContent = '';
  }
  get className() { return this._className; }
  set className(v) {
    this._className = String(v || '');
    this.classList._set = new Set(this._className.split(/\s+/).filter(Boolean));
  }
  get innerHTML() { return this._innerHTML || this.children.map((c) => c.toHtml()).join(''); }
  set innerHTML(v) { this._innerHTML = String(v || ''); this.children = []; }
  get textContent() {
    if (this.children.length) return this.children.map((c) => c.textContent).join('');
    return this._textContent || this._innerHTML.replace(/<[^>]+>/g, '');
  }
  set textContent(v) { this._textContent = String(v ?? ''); this.children = []; }
  appendChild(c) {
    if (c == null) return c;
    if (typeof c === 'string') {
      const tn = new FakeElement('#text');
      tn._textContent = c;
      this.children.push(tn);
      return tn;
    }
    c.parentNode = this;
    this.children.push(c);
    return c;
  }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); }
  setAttribute(k, v) {
    this.attributes.set(k, String(v));
    if (k === 'class') this.className = String(v);
    if (k.startsWith('data-')) {
      const prop = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[prop] = String(v);
    }
  }
  getAttribute(k) { return this.attributes.get(k) ?? null; }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter((f) => f !== fn));
  }
  click() { (this.listeners.get('click') || []).forEach((fn) => fn({ target: this, currentTarget: this, stopPropagation() {}, preventDefault() {} })); }
  scrollIntoView() {}
  querySelectorAll(sel) {
    const out = [];
    const visit = (node) => {
      if (!(node instanceof FakeElement) || node.tagName === '#TEXT') return;
      const m = sel.match(/^\[([^=\]]+)="([^"]+)"\]$/);
      if (m && node.getAttribute(m[1]) === m[2]) out.push(node);
      else if (sel.startsWith('.') && node.classList.contains(sel.slice(1))) out.push(node);
      node.children.forEach(visit);
    };
    this.children.forEach(visit);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  toHtml() {
    if (this.tagName === '#TEXT') return this._textContent;
    const attrs = [];
    if (this._className) attrs.push(`class="${this._className}"`);
    for (const [k, v] of this.attributes.entries()) {
      if (k !== 'class') attrs.push(`${k}="${v}"`);
    }
    const inner = this._innerHTML || this.children.map((c) => c.toHtml()).join('');
    return `<${this.tagName.toLowerCase()}${attrs.length ? ' ' + attrs.join(' ') : ''}>${inner}</${this.tagName.toLowerCase()}>`;
  }
}

const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
  setItem: (k, v) => memStorage.set(k, String(v)),
  removeItem: (k) => memStorage.delete(k),
  clear: () => memStorage.clear(),
};
globalThis.window = globalThis.window || {
  scrollX: 0,
  scrollY: 0,
  scrollTo() {},
  addEventListener() {},
  removeEventListener() {},
  getSelection: () => ({ toString: () => '' }),
};
globalThis.location = { hash: '#/read/study' };
globalThis.Node = FakeElement;
globalThis.Element = FakeElement;
globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  createElementNS: (_ns, tag) => new FakeElement(tag),
  createTextNode: (t) => { const el = new FakeElement('#text'); el._textContent = String(t); return el; },
  createDocumentFragment: () => new FakeElement('fragment'),
  getElementById: () => null,
  body: new FakeElement('body'),
  documentElement: { scrollTop: 0 },
  addEventListener() {},
  removeEventListener() {},
};
globalThis.requestAnimationFrame = (fn) => fn();

const memDb = new Map();
const getStoreMap = (store) => {
  if (!memDb.has(store)) memDb.set(store, new Map());
  return memDb.get(store);
};
db.init = async () => {};
db.put = async (store, item) => { getStoreMap(store).set(item.id, structuredClone(item)); return item; };
db.get = async (store, id) => { const v = getStoreMap(store).get(id); return v ? structuredClone(v) : null; };
db.getAll = async (store) => [...getStoreMap(store).values()].map((x) => structuredClone(x));
db.delete = async (store, id) => { getStoreMap(store).delete(id); };

let pass = 0;
async function test(name, fn) {
  await fn();
  pass += 1;
  console.log(`  ✓ ${name}`);
}

console.log('\n[1/5] 录入台紧凑化改造（无查找按钮 + 页码96px与题号同行 + 250ms防抖/回车/失焦）');

await test('录入台已删除「查找篇目/题目」按钮，页码与题号并排同一行并支持 250ms 防抖与回车/失焦刷新', () => {
  const modalSrc = read('src/components/quick-capture-modal.js');
  const cssSrc = read('assets/css/layout.css');

  assert.equal(modalSrc.includes('qc-doc-find-btn'), false, '必须彻底删除查找按钮 data-testid');
  assert.equal(modalSrc.includes('查找篇目 / 题目'), false, '必须彻底删除「查找篇目 / 题目」按钮');
  assert.equal(modalSrc.includes('查找题目'), false, '必须彻底删除「查找题目」按钮');

  assert.ok(modalSrc.includes('qc-doc-inline-row'), '页码与题号下拉必须并排放在同一行容器内');
  assert.ok(modalSrc.includes('setTimeout(renderList, 250)'), '页码输入必须使用 250ms 防抖自动刷新');
  assert.ok(modalSrc.includes("e.key === 'Enter'") && modalSrc.includes("addEventListener('blur'"), '必须支持回车与失焦立即刷新');
  assert.ok(cssSrc.includes('.qc-doc-inline-row') && cssSrc.includes('width: 96px') && cssSrc.includes('flex: 0 0 96px'), '页码框应锁定约 96px 紧凑宽度');
  assert.ok(cssSrc.includes('.qc-doc-qno-field') && cssSrc.includes('flex: 1 1 auto'), '题号下拉框应 flex: 1 填满同行余宽');
  assert.ok(cssSrc.includes('@media (max-width: 390px)'), '应适配 390px 手机窄屏不溢出');
});

console.log('\n[2/5] 语文双端彻底清题（含《左镰》尾部带空格 6./7.）+ 真实标题优先级提取');

await test('stripChineseExercises 100% 剔除《左镰》尾部带空格 6./7. 选择题与篇首上篇残题 + Markdown 噪音', () => {
  const dirtyText = [
    '7. 下列对小说艺术特色的分析鉴赏，不正确的一项是（ ）（3分）',
    'A. 鲁迅善于写人物对话，传神地表现人物个性。',
    '8. 请结合文本简要分析作者是如何塑造“墨子”形象的。（6分）',
    '### 题组 2 阅读下面的文字，完成6\\~9题。',
    '### 左镰（节选）',
    '莫言',
    '那个手持左镰蹲在树林子割草的少年名叫田奎，是田千亩唯一的儿子。田奎比我大五岁，是我二哥的同班同学。',
    '许多年过去了，我还是经常梦到在村头的大槐树下看打铁的情景。少年就这样成长，梦就这样成为现实。',
    '   6. 下列对小说相关内容的理解与分析，不恰当的一项是（ ）（3分）',
    '   A. 田千亩在第三节中虽并未正式出场，但隐约可知其重要作用。',
    '   B. “我”因不擅长割草而被家人批评。',
    '   C. “我”走向藏有大蛇的坟墓。',
    '   D. 第六节详写打铁情景。',
    '  7. 下列对小说艺术技巧和手法的理解与分析，不恰当的一项是（ ）（3分） A. 前者浪漫主义 B. 第一人称叙事',
  ].join('\n');

  const clean = stripChineseExercises(dirtyText);
  assert.ok(clean.includes('田奎') && clean.includes('梦就这样成为现实'), '应完整保留纯净正文');
  assert.equal(/鲁迅|墨子|###|6\\~9|下列对小说|田千亩在第三节|艺术技巧/.test(clean), false, '前后习题与 Markdown 噪音必须 100% 剔除');
  assert.equal(validateChineseBodyText(clean).ok, true);

  // 真实书库 P76-78 验证
  const r76_78 = extractChineseRangeCleanText(cnBook, 76, 78);
  assert.equal(r76_78.ok, true);
  assert.equal(r76_78.bodyValid, true);
  assert.equal(r76_78.title, '左镰（节选）');
  assert.equal(/下列对小说|田千亩在第三节|鲁迅|墨子|###/.test(r76_78.text), false);

  const pEntry = listEntriesInRange(cnBook, 76, 78).find((e) => e.kind === 'passage');
  const pPay = extractChineseEntryPayload(cnBook, pEntry);
  assert.equal(/下列对小说|鲁迅|###/.test(pPay.text), false);
});

await test('extractCleanChineseTitle 严格按优先级提取标题：真实篇名 > 文末出处（选自/节选自/摘编自/作者《书名》）> 禁书名/页码/基础', () => {
  assert.equal(
    extractCleanChineseTitle('### 左镰（节选）\n莫言\n那个手持左镰的少年名叫田奎。', { bookName: '2026陈焕文高考语文135' }),
    '左镰（节选）'
  );
  assert.equal(
    extractCleanChineseTitle('夫将材有九：道之以德，齐之以礼。\n（节选自《将苑·将材》）', { bookName: '2026陈焕文高考语文135' }),
    '《将苑·将材》'
  );
  assert.equal(
    extractCleanChineseTitle('客说春申君曰：汤以亳，武王以镐。\n（选自《战国策·楚策四》）', { bookName: '2026陈焕文高考语文135' }),
    '《战国策·楚策四》'
  );
  assert.equal(
    extractCleanChineseTitle('余观太宗常屈己以从群臣之议。\n（曾巩《书魏郑公传》，有删改）', { bookName: '2026陈焕文高考语文135' }),
    '《书魏郑公传》'
  );
  assert.equal(
    extractCleanChineseTitle('曹玮守秦州，立文盈关。\n选自龙川别志', { bookName: '2026陈焕文高考语文135' }),
    '《龙川别志》'
  );
  const noBookTitle = extractCleanChineseTitle('### 基础\n### 2026陈焕文高考语文135\n君子博学而日参省乎己。', { bookName: '2026陈焕文高考语文135', startPage: 12 });
  assert.equal(/基础|2026陈焕文|第\s*12\s*页/.test(noBookTitle), false, `严禁把书名/基础/页码当标题，实得：${noBookTitle}`);
});

console.log('\n[3/5] 5 大论证结构 Prompt 专属框架 + 全部 5 种 diagram.layout 卡片结构图与拆解竖栏');

await test('5 大论证结构词典、Prompt 专属分析框架、预选锁定与反套话黑名单完备', () => {
  assert.equal(CLASSICAL_ARGUMENT_STRUCTURES.length, 5);
  assert.equal(CLASSICAL_STRUCTURE_MODELS.length, 5);
  assert.deepEqual(
    CLASSICAL_ARGUMENT_STRUCTURES.map((s) => [s.key, s.name]),
    [
      ['total_parallel', '总分并列'],
      ['refute_establish', '破立结合'],
      ['contrast', '正反对比'],
      ['story_to_reason', '借事寓理'],
      ['progressive', '层进推因'],
    ]
  );

  // 自动判定模式：必须同时注入全部 5 种专属框架与全部 9 条黑名单套话
  const autoPrompt = buildClassicalPrompt('六国破灭，非兵不利，战不善，弊在赂秦。');
  assert.equal(autoPrompt, buildClassicalCapturePrompt('六国破灭，非兵不利，战不善，弊在赂秦。'));
  for (const s of CLASSICAL_ARGUMENT_STRUCTURES) {
    assert.ok(autoPrompt.includes(s.key) && autoPrompt.includes(s.name), `Prompt 应包含 ${s.key} ${s.name}`);
  }
  assert.ok(autoPrompt.includes('总纲句') && autoPrompt.includes('所破靶子') && autoPrompt.includes('正面立证') && autoPrompt.includes('由事入理转折句') && autoPrompt.includes('按步剥笋'));
  for (const c of CLASSICAL_CLICHE_BLACKLIST) {
    assert.ok(autoPrompt.includes(c), `Prompt 必须包含反套话禁词「${c}」`);
  }

  // 用户手动预选每种结构时，Prompt 必须明确锁定该结构框架
  for (const s of CLASSICAL_ARGUMENT_STRUCTURES) {
    const locked = buildClassicalPrompt('测试原文。', { structureType: s.key });
    assert.ok(locked.includes('用户已指定论证结构') && locked.includes(s.name) && locked.includes(`"structureType": "${s.key}"`), `预选 ${s.key} 时应锁定对应框架`);
  }
  assert.equal(normalizeClassicalStructureType('立靶驳谬'), 'refute_establish');
  assert.equal(getClassicalStructureMeta('借事寓理')?.key, 'story_to_reason');
});

await test('renderClassicalDiagramHtml：全部 5 种 diagram.layout 拓扑均能无报错渲染卡片图与右侧论证母模拆解竖栏', () => {
  for (const s of CLASSICAL_ARGUMENT_STRUCTURES) {
    const sampleDiagram = {
      layout: s.key,
      topNode: { tag: '总纲', title: `${s.name}核心主旨`, subtitle: '第1段提纲挈领', paraIndex: 1 },
      branches: [
        { tag: '支线一', title: '第一维论据（第2段）', body: '具体史例支撑一', paraIndex: 2 },
        { tag: '支线二', title: '第二维论据（第3段）', body: '具体史例支撑二', paraIndex: 3 },
      ],
      transitionNode: { tag: '推进转折', title: '过渡推演（第4段）', subtitle: '由浅入深或由事入理', paraIndex: 4 },
      bottomNode: { tag: '收束', title: '核心归结与讽戒（第5段）', subtitle: '落回现实警醒', paraIndex: 5 },
      sideOutline: [
        { tag: '总', text: `${s.name}顶层结构` },
        { tag: '分', text: '双支展开论证' },
        { tag: '结', text: '收束点题' },
      ],
    };
    const html = renderClassicalDiagramHtml(sampleDiagram, s.key);
    assert.ok(html.includes(`data-layout="${s.key}"`), `${s.key} 应带对应 layout 标记`);
    assert.ok(html.includes('data-testid="cn-argument-diagram"'), `${s.key} 应渲染卡片结构图容器`);
    assert.ok(html.includes('data-testid="cn-diag-card"'), `${s.key} 应渲染可点击结构卡片`);
    assert.ok(html.includes('data-testid="cn-diag-side-rail"'), `${s.key} 应渲染右侧「论证母模拆解」竖栏`);
    assert.ok(html.includes('论证母模拆解'), `${s.key} 右侧竖栏标题应清晰`);
    assert.ok(html.includes('<svg'), `${s.key} 应绘制折线/向下箭头连接线`);
    assert.ok(html.includes('data-para-index="2"') && html.includes('data-para-index="5"'), `${s.key} 卡片必须绑定真实 paraIndex 联动左文`);
  }
});

console.log('\n[4/5] matchHighlightSpans 高容错原文高亮（含 ①② 注释号与标点微差）+ 材料二段号归 1');

await test('matchHighlightSpans：原文含 ①② 注释号、标点/引号/空白微差时仍 100% 标中总论点与骨架句且零丢字', () => {
  const paraWithNotes = '六国破灭①，非兵不利，战不善②，弊在赂秦。古人云：“以地事秦③，犹抱薪救火，薪不尽，火不灭。”此言得之。';
  const highlights = [
    // AI 返回的 quote 不含 ①② 且用半角逗号/空格微差
    { id: 'h1', quote: '六国破灭,非兵不利,战不善,弊在赂秦', role: 'thesis', tag: '总论点中心句', targetField: 'corePoint', isSkeleton: true },
    // AI 返回的 quote 不含 ③ 且用直引号
    { id: 'h2', quote: '"以地事秦，犹抱薪救火，薪不尽，火不灭。"', role: 'evidence', tag: '喻证中心句', targetField: 'method', isSkeleton: true },
  ];
  const tokens = matchHighlightSpans(paraWithNotes, highlights, {
    thesisQuote: '六国破灭，非兵不利，战不善，弊在赂秦。',
  });

  // 拼接所有 token.text 必须 100% 精确还原原文
  assert.equal(tokens.map((t) => t.text).join(''), paraWithNotes, '切分 token 拼接后必须 100% 还原原文不丢字');

  const hlTokens = tokens.filter((t) => t.kind === 'highlight');
  assert.equal(hlTokens.length, 2, '含 ①② 注释号与标点微差的两处高亮均须 100% 命中');
  assert.equal(hlTokens[0].highlight.role, 'thesis');
  assert.equal(hlTokens[0].highlight.isSkeleton, true);
  assert.ok(hlTokens[0].text.includes('六国破灭①') && hlTokens[0].text.includes('弊在赂秦'), '反映射坐标必须完整框住原文带注释号的总论点句');
  assert.equal(hlTokens[1].highlight.isSkeleton, true);
  assert.ok(hlTokens[1].text.includes('以地事秦③') && hlTokens[1].text.includes('火不灭'));

  // 即使 highlights 为空，仅传 thesisQuote 也必须 100% 标中总论点（绝不全灰）
  const thesisOnly = matchHighlightSpans(paraWithNotes, [], { thesisQuote: '六国破灭，非兵不利，战不善，弊在赂秦' });
  assert.ok(thesisOnly.some((t) => t.kind === 'highlight' && t.highlight.role === 'thesis' && t.highlight.isSkeleton), '仅凭 thesisQuote 亦必须标中总论点且点亮骨架');
});

await test('材料二拆出独立议论文后：段落编号与 layers[].paraIndex 严格从「第 1 段」重新起算', async () => {
  const rawMulti = [
    '材料一：',
    '曹玮守秦州，立文盈关。',
    '关之所在，最为要害。',
    '材料二：',
    '夫将材有九：道之以德，齐之以礼。',
    '见贤若不及，从谏如顺流，此之谓大将。',
    '（节选自《将苑·将材》）',
  ].join('\n');
  const mats = splitClassicalMaterials(rawMulti);
  assert.equal(mats.length, 2);

  // 模拟 AI 误把材料二 paraIndex 写成 5、6 → normalizeClassicalLayersV21 必须强制归 1、2
  const normalizedLayers = normalizeClassicalLayersV21([
    { paraIndex: 5, heading: '立九等将材总纲', corePoint: '总论将材九等标准', method: '分类列举', hinge: '总领句“夫将材有九”' },
    { paraIndex: 6, heading: '大将之德与谋略', corePoint: '见贤从谏宽刚并济', method: '排比递进', hinge: '收束“此之谓大将”' },
  ], 'total_parallel');
  assert.deepEqual(normalizedLayers.map((l) => l.paraIndex), [1, 2], '材料二 layers[].paraIndex 必须重置从 1 开始');

  const batchRes = await saveClassicalMaterialsBatch([
    {
      label: '材料一',
      title: '《龙川别志》',
      isArgumentative: false,
      includeInLibrary: false,
      text: mats[0].text,
      points: [{ term: '守', category: 'shici', sentence: '曹玮守秦州', meaning: '镇守' }],
    },
    {
      label: '材料二',
      title: '《将苑·将材》',
      structureType: 'total_parallel',
      isArgumentative: true,
      includeInLibrary: true,
      text: mats[1].text,
      thesis: { quote: '夫将材有九：道之以德，齐之以礼。', summary: '按德礼智勇分论九等将材' },
      flowSummary: '总提九等（第1段） → 落脚大将（第2段）',
      layers: normalizedLayers,
      points: [{ term: '齐', category: 'shici', sentence: '齐之以礼', meaning: '整治、规范' }],
    },
  ]);
  assert.equal(batchRes.savedPassages.length, 1);
  assert.deepEqual(batchRes.savedPassages[0].layers.map((l) => l.paraIndex), [1, 2]);

  // 同篇多材料块编号同样重置从第 1 段起算
  const paraNoMap = computeClassicalParagraphNumbers([
    { kind: 'banner', subKind: 'material', text: '材料一' },
    { kind: 'layer', layerIndex: 0, text: 'a1' },
    { kind: 'layer', layerIndex: 1, text: 'a2' },
    { kind: 'banner', subKind: 'material', text: '材料二' },
    { kind: 'layer', layerIndex: 2, text: 'b1' },
  ]);
  assert.equal(paraNoMap.get(2), 1);
});

console.log('\n[5/5] 端到端 V2.1《六国论》双视图渲染（联动点亮 + 抽骨透视）+ 红线核验');

await test('V2.1《六国论》完整 JSON 解析落库 → 双视图精准渲染（三色高亮、实打实三栏、抽骨亮骨不发灰、卡片结构图）', async () => {
  const demoLiuguo = DEMO_COMPARISON_PASSAGES.find((p) => p.title.includes('六国论'));
  assert.ok(demoLiuguo && demoLiuguo.structureType === 'refute_establish' && demoLiuguo.diagram);

  const v21Json = JSON.stringify({
    materials: [{
      label: '全文',
      title: '《六国论》',
      source: '苏洵 · 嘉祐集',
      isArgumentative: true,
      structureType: 'refute_establish',
      thesis: demoLiuguo.thesisObj,
      flowSummary: demoLiuguo.flowSummary,
      layers: demoLiuguo.layers,
      diagram: demoLiuguo.diagram,
      points: [
        { term: '率', category: 'shici', sentence: '六国互丧，率赂秦耶？', meaning: '全都', misconception: '易误作率领' },
      ],
    }],
  });

  const diag = parseClassicalDiagnosisJson(v21Json, demoLiuguo.rawText);
  assert.equal(diag.ok, true);
  assert.equal(diag.data.structureType, 'refute_establish');
  assert.equal(diag.data.thesisQuote, '六国破灭，非兵不利，战不善，弊在赂秦。');
  assert.equal(diag.data.layers.length, 4);
  assert.ok(diag.data.diagram && diag.data.diagram.layout === 'refute_establish');

  const pJson = parseClassicalJSON(v21Json);
  assert.equal(pJson.ok, true);
  assert.equal(pJson.data.structureType, 'refute_establish');
  assert.ok(pJson.data.diagram);

  const saved = await saveClassicalPassage(diag.data, { rawText: demoLiuguo.rawText });

  // 模式一：联动点亮
  const hostLink = new FakeElement('div');
  const clean1 = await renderChineseStudyRoomView(hostLink, { id: saved.id, mode: 'link' });
  const htmlLink = hostLink.toHtml();
  assert.ok(htmlLink.includes('cn-thesis-bar'), '应渲染全篇总纲卡');
  assert.ok(htmlLink.includes('总论点中心句'), '应精确标中总论点行内微胶囊');
  assert.ok(htmlLink.includes('is-thesis') && htmlLink.includes('is-evidence') && htmlLink.includes('is-hinge'), '应渲染绿/琥珀/蓝三色高亮');
  assert.ok(htmlLink.includes('破题直指核心：弊在赂秦'), '右栏应呈现真实分论点分析');
  assert.equal(htmlLink.includes('暂未标注'), false, 'V2.1 精读完成篇目右栏严禁出现「暂未标注」空壳');
  assert.equal(htmlLink.includes('cn-cl-unrefined-banner'), false);
  clean1?.();

  // 模式二：抽骨透视
  const hostSkel = new FakeElement('div');
  const clean2 = await renderChineseStudyRoomView(hostSkel, { id: saved.id, mode: 'skeleton' });
  const htmlSkel = hostSkel.toHtml();
  assert.ok(htmlSkel.includes('cn-skel-core-sent'), '抽骨透视左栏必须亮起核心骨架句（绝不全灰）');
  assert.ok(htmlSkel.includes('cn-sent-dimmed'), '非核心铺陈应淡化为浅灰');
  assert.ok(htmlSkel.includes('data-testid="cn-argument-diagram"'), '抽骨透视右栏必须渲染《六国论》卡片结构图');
  assert.ok(htmlSkel.includes('data-testid="cn-diag-side-rail"') && htmlSkel.includes('论证母模拆解'), '必须渲染右侧论证母模拆解竖栏');
  assert.ok(htmlSkel.includes('为国者无使为积威之所劫哉'), '底卡应展示卒章显志核心句');
  clean2?.();
});

await test('红线核验：full_md_books.json SHA256 与 614 张原图零改动', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'));
  const sha = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgs = fs.readdirSync(path.join(ROOT, 'assets/bank/images')).filter((f) => f.endsWith('.webp'));
  assert.equal(imgs.length, 614);
});

console.log(`\n通过 ${pass} 项 V2.1 验收断言`);
