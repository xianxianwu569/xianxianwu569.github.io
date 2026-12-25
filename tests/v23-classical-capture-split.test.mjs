/**
 * V2.3 文言文精读室瘦身 + 录入处物理分段硬锁定与双重校准 + 结构/实词双独立通道 + 节选标题防串篇 验收测试
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* ---------- 轻量 Fake DOM / Storage 环境，供端到端渲染 study-room ---------- */
class FakeClassList {
  constructor(el) {
    this.el = el;
    this.set = new Set();
  }
  _sync() { this.el._className = [...this.set].join(' '); }
  _from(str) { this.set = new Set(String(str || '').split(/\s+/).filter(Boolean)); }
  add(...names) { names.forEach((n) => n && this.set.add(n)); this._sync(); }
  remove(...names) { names.forEach((n) => this.set.delete(n)); this._sync(); }
  toggle(name, force) {
    const on = force === undefined ? !this.set.has(name) : Boolean(force);
    if (on) this.set.add(name);
    else this.set.delete(name);
    this._sync();
    return on;
  }
  contains(name) { return this.set.has(name); }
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
  get className() { return this._className; }
  set className(v) { this._className = String(v || ''); this.classList._from(this._className); }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(v) { this._innerHTML = String(v || ''); this.children = []; }
  get textContent() {
    if (this._textContent) return this._textContent;
    return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
  }
  set textContent(v) { this._textContent = String(v || ''); this.children = []; }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }
  getAttribute(k) { return this.attributes[k] ?? null; }
  appendChild(child) {
    if (child && typeof child === 'object') child.parentNode = this;
    this.children.push(child);
    return child;
  }
  addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); }
  removeEventListener(ev, fn) { if (this.listeners[ev]) this.listeners[ev] = this.listeners[ev].filter((f) => f !== fn); }
  click(extra = {}) {
    const evt = { target: this, currentTarget: this, stopPropagation() {}, preventDefault() {}, ...extra };
    (this.listeners.click || []).forEach((fn) => fn(evt));
  }
  scrollIntoView() { this.scrolled += 1; }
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
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  toHtml() {
    const tag = this.tagName.toLowerCase();
    const attrs = [];
    if (this._className) attrs.push(`class="${this._className}"`);
    for (const [k, v] of Object.entries(this.attributes)) attrs.push(`${k}="${v}"`);
    for (const [k, v] of Object.entries(this.dataset)) {
      const kebab = `data-${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
      if (!(kebab in this.attributes)) attrs.push(`${kebab}="${v}"`);
    }
    const inner = this._innerHTML || this._textContent || this.children.map((c) => (typeof c === 'string' ? c : c.toHtml())).join('');
    return `<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>${inner}</${tag}>`;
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
await db.init();
const { DAY, startOfDay } = await import('../src/core/review.js');
const {
  segmentClassicalPhysicalParagraphs,
  buildClassicalStructurePrompt,
  parseClassicalStructureResponse,
  buildClassicalPointsPrompt,
  parseClassicalPointsResponse,
  DEMO_COMPARISON_PASSAGES,
} = await import('../src/core/chinese-study.js');
const {
  splitClassicalMaterials,
  saveClassicalPassage,
  saveClassicalPointsOnly,
} = await import('../src/core/classical.js');
const {
  extractCleanChineseTitle,
  extractChinesePassageTitle,
  listEntriesInRange,
  extractChineseEntryPayload,
} = await import('../src/core/doc-picker.js');
const { buildTodayFlashQueues, buildFourRoundMemoryQueues } = await import('../src/core/train-engine.js');
const { buildNoApiPromptForTab } = await import('../src/components/quick-capture-modal.js');
const { renderChineseStudyRoomView } = await import('../src/views/read/study-room.js');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const JIEJI_RAW =
  '居官不言廉，廉盖居官者分内事。孰不知廉可以服人？然中无所主，则见利易动。盍思人生贫富，固有定分，越分过取，此有所得，彼必有亏。况明有三尺，一陷贪墨，终身不可洗濯。故可饥、可寒、可杀、可戮，独不可一毫妄取。苟有一毫妄取，虽有奇才异能，终不能以善其后。故为官者当以廉为先，而能廉者必深知分定之说。\n（节选自《州县提纲·洁己》）';

console.log('\n[1/5] 任务 1：文言文精读室彻底瘦身，移除顶栏与空态 AI 精读 / 免 API 助手入口');

await test('文言文精读室（有图态 + 无图空态）渲染结果均不再包含「AI 精读」「免 API 助手」按钮', async () => {
  const demo = DEMO_COMPARISON_PASSAGES.find((p) => p.title.includes('六国论'));
  const savedWithGraph = await saveClassicalPassage(
    {
      title: '《六国论》',
      source: '苏洵',
      structureType: 'total_parallel',
      physicalParagraphs: segmentClassicalPhysicalParagraphs(demo.rawText),
      paragraphs: demo.paragraphs,
      graph: demo.graph,
      points: [],
    },
    { rawText: demo.rawText }
  );

  const host1 = new FakeElement('div');
  const cleanup1 = await renderChineseStudyRoomView(host1, { id: savedWithGraph.id });
  const html1 = host1.toHtml();
  assert.equal(html1.includes('AI 精读'), false, '顶栏严禁出现「AI 精读」按钮');
  assert.equal(html1.includes('免 API 助手'), false, '顶栏严禁出现「免 API 助手」按钮');
  assert.equal(html1.includes('cn-detail-ai-refine'), false, '不得残留 cn-detail-ai-refine');
  assert.equal(html1.includes('cn-detail-noapi-refine'), false, '不得残留 cn-detail-noapi-refine');
  assert.ok(html1.includes('《六国论》') && html1.includes('议论文') && html1.includes('总分并列'));
  assert.ok(html1.includes('删除该篇') && html1.includes('退出精读'), '顶栏右侧仅保留删除该篇与退出精读');
  cleanup1?.();

  // 无结构网图空态也严禁出现 AI / 免 API 触发按钮
  const savedEmpty = await saveClassicalPassage(
    { title: '《州县提纲·洁己》', source: '陈襄', points: [] },
    { rawText: JIEJI_RAW }
  );
  const host2 = new FakeElement('div');
  const cleanup2 = await renderChineseStudyRoomView(host2, { id: savedEmpty.id });
  const html2 = host2.toHtml();
  assert.ok(html2.includes('cn-graph-empty-state'), '无图时应展示清爽空态');
  assert.equal(html2.includes('AI 一键精读') || html2.includes('cn-cl-run-ai-refine'), false, '空态不得包含 AI 一键精读按钮');
  assert.equal(html2.includes('免 API 助手') || html2.includes('cn-cl-open-noapi-refine'), false, '空态不得包含免 API 助手触发按钮');
  cleanup2?.();
});

console.log('\n[2/5] 任务 2：全站唯一结构分析 Prompt 显式带 [第1段][第2段][第3段] 且彻底移除实词要求');

await test('buildClassicalStructurePrompt 与录入处免 API 结构 Prompt 共用，带显式 [第1段]..[第3段] 且不含实词/points 抽取指令', () => {
  const physParas = segmentClassicalPhysicalParagraphs(JIEJI_RAW);
  assert.equal(physParas.length, 3, `《州县提纲·洁己》物理分段应确定为 3 段，实得 ${physParas.length}`);
  assert.ok(physParas[0].includes('居官不言廉'));
  assert.ok(physParas[1].includes('盍思人生贫富') || physParas[1].includes('况明有三尺'));
  assert.ok(physParas[2].includes('一毫妄取') || physParas[2].includes('深知分定之说'));

  // 幂等性校验：再次传入同一数组或拼接文本必须 100% 一致
  assert.deepEqual(segmentClassicalPhysicalParagraphs(physParas), physParas);
  assert.deepEqual(segmentClassicalPhysicalParagraphs(physParas.join('\n\n')), physParas);

  const apiPrompt = buildClassicalStructurePrompt(JIEJI_RAW);
  const noApiPrompt = buildNoApiPromptForTab('classical', JIEJI_RAW, { mode: 'structure' });
  assert.equal(apiPrompt, noApiPrompt, '录入处 API 与免 API 结构分析必须共用同一套 Prompt 引擎');

  assert.ok(apiPrompt.includes('[第1段]') && apiPrompt.includes('[第2段]') && apiPrompt.includes('[第3段]'), '结构 Prompt 必须显式标注 [第1段][第2段][第3段]');
  assert.ok(apiPrompt.includes('原文共有 3 段'), '结构 Prompt 必须明文锁定原文段数');
  assert.ok(apiPrompt.includes('严禁全部填 1'), '结构 Prompt 必须禁止节点全标 1');
  assert.ok(apiPrompt.includes('横向并列分叉') && apiPrompt.includes('dashed'), '结构 Prompt 必须要求并列/对比横向分叉与虚线边');

  // 彻底移除实词/虚词/活用（points）抽取要求
  assert.equal(apiPrompt.includes('"points"'), false, '结构 Prompt JSON Schema 严禁包含 "points" 字段');
  assert.equal(apiPrompt.includes('核心实词') || apiPrompt.includes('词类活用') || apiPrompt.includes('shici|xuci'), false, '结构 Prompt 不得包含实词/虚词/活用抽取指令');
});

console.log('\n[3/5] 任务 2：解析层双重段号校准（《州县提纲·洁己》误塞第 1 段高亮 + 全标 1 / 错标 2 节点自动归位）');

await test('parseClassicalStructureResponse：误塞第 1 段的 2/3 段高亮自动归位 + 全标 1/错标 2 网图节点自动校准回 [1,2,3] 并精准渲染精读室', async () => {
  const physParas = segmentClassicalPhysicalParagraphs(JIEJI_RAW);
  assert.equal(physParas.length, 3);

  // 故意构造「最恶劣」AI 输出：
  // 1) paragraphs 只有 paraIndex: 1，把第 2、3 段的原句全塞进第 1 段；
  // 2) graph.nodes 3 个节点里，第 2 个节点错标成 1，第 3 个节点错标成 2（以及再测一组全标 1）！
  const buggyAiJson1 = JSON.stringify({
    materials: [
      {
        label: '全文',
        title: '《州县提纲·洁己》',
        source: '陈襄',
        isArgumentative: true,
        structureType: 'progressive',
        paragraphs: [
          {
            paraIndex: 1,
            highlights: [
              { quote: '居官不言廉，廉盖居官者分内事。', category: 'thesis', badge: '总论点' },
              { quote: '然中无所主，则见利易动。', category: 'logicWord', badge: '逻辑词·转折' },
              // 实际在第 1 段末句
              { quote: '盍思人生贫富，固有定分，越分过取，此有所得，彼必有亏。', category: 'method', badge: '论证·道理' },
              // 实际在第 2 段，被 AI 误塞进第 1 段！
              { quote: '况明有三尺，一陷贪墨，终身不可洗濯。', category: 'evidence', badge: '论据·法度' },
              { quote: '故可饥、可寒、可杀、可戮，独不可一毫妄取。', category: 'subThesis', badge: '核心底线' },
              // 实际在第 3 段，被 AI 误塞进第 1 段！
              { quote: '故为官者当以廉为先，而能廉者必深知分定之说。', category: 'conclusion', badge: '归结警示' },
            ],
          },
        ],
        graph: {
          layout: 'progressive',
          nodes: [
            { id: 'n1', paraIndex: 1, role: '提出总论点', title: '居官以廉为分内事，贫富有定分', summary: '点明为官本分在于廉洁，若内心无主见利易动，越分过取必有所亏。', tone: 'green', row: 0, col: 0 },
            { id: 'n2', paraIndex: 1, role: '深析法度与底线', title: '明有三尺不可洗濯，独不可一毫妄取', summary: '一陷贪墨终身不可洗濯，故可饥寒杀戮独不可一毫妄取，奇才异能亦不能善其后。', tone: 'amber', row: 1, col: 0 },
            { id: 'n3', paraIndex: 2, role: '归结警示', title: '为官者当以廉为先，深知分定之说', summary: '总束全文：为官者当以廉为先，能廉者必深知分定之说。', tone: 'green', row: 2, col: 0 },
          ],
          edges: [
            { from: 'n1', to: 'n2', relation: '递进', style: 'solid' },
            { from: 'n2', to: 'n3', relation: '因果推演', style: 'solid' },
          ],
        },
        // 即使外部 AI 违规多吐了 points，结构通道解析器也绝不混入
        points: [{ term: '廉', category: 'shici', sentence: '居官不言廉', meaning: '廉洁' }],
      },
    ],
  });

  const parsed1 = parseClassicalStructureResponse(buggyAiJson1, physParas);
  assert.equal(parsed1.ok, true, `结构解析应成功，实得错误：${parsed1.error}`);
  assert.equal(parsed1.data.points.length, 0, '结构通道严禁输出或夹带 points 实词卡');
  assert.deepEqual(parsed1.data.physicalParagraphs, physParas, '物理分段数组必须严格锁定');
  assert.equal(parsed1.data.paragraphs.length, 3, '校准后必须覆盖全部 3 段');
  assert.deepEqual(parsed1.data.paragraphs.map((p) => p.paraIndex), [1, 2, 3]);
  assert.ok(parsed1.data.paragraphs[0].highlights.length >= 2, '第 1 段应保留其高亮');
  assert.ok(parsed1.data.paragraphs[1].highlights.length >= 2, '第 2 段误塞进第 1 段的 2 处高亮必须自动归位到第 2 段');
  assert.ok(parsed1.data.paragraphs[2].highlights.length >= 1, '第 3 段误塞进第 1 段的高亮必须自动归位到第 3 段');
  assert.ok(parsed1.data.paragraphs[1].highlights.some((h) => h.quote.includes('明有三尺')), '第 2 段应精准包含「明有三尺」高亮');
  assert.ok(parsed1.data.paragraphs[2].highlights.some((h) => h.quote.includes('深知分定之说')), '第 3 段应精准包含「深知分定之说」高亮');
  assert.deepEqual(
    parsed1.data.graph.nodes.map((n) => n.paraIndex),
    [1, 2, 3],
    `网图节点段号必须从 [1, 1, 2] 自动校准为 [1, 2, 3]，实得 ${JSON.stringify(parsed1.data.graph.nodes.map((n) => n.paraIndex))}`
  );

  // 再测「全标 1」极端情况（3 个节点 paraIndex 全填 1）
  const allOnesJson = buggyAiJson1.replace('"paraIndex": 2', '"paraIndex": 1');
  const parsedAllOnes = parseClassicalStructureResponse(allOnesJson, physParas);
  assert.equal(parsedAllOnes.ok, true);
  assert.deepEqual(parsedAllOnes.data.graph.nodes.map((n) => n.paraIndex), [1, 2, 3], '全标 1 的 3 个节点必须全部精准校准回 [1, 2, 3]');

  // 端到端落库 + 渲染精读室：验证 3 个物理段均有高亮 span，且节点分别显示【第1段】【第2段】【第3段】
  const saved = await saveClassicalPassage(parsed1.data, { rawText: physParas.join('\n\n') });
  assert.deepEqual(saved.physicalParagraphs, physParas, '入库必须严格保存一致的 physicalParagraphs');

  const host = new FakeElement('div');
  const cleanup = await renderChineseStudyRoomView(host, { id: saved.id });
  const paraBlocks = host.querySelectorAll('[data-testid="cn-para-block"]');
  assert.equal(paraBlocks.length, 3, '精读室不得二次重切，必须精准渲染 3 段');
  paraBlocks.forEach((blk, idx) => {
    const hls = blk.querySelectorAll('[data-testid="cn-hl-span"]');
    assert.ok(hls.length >= 1, `精读室第 ${idx + 1} 段必须精准高亮，实得 ${hls.length} 处`);
  });
  const html = host.toHtml();
  assert.ok(html.includes('【第1段 · 提出总论点】') && html.includes('【第2段 · 深析法度与底线】') && html.includes('【第3段 · 归结警示】'), '网图 3 个节点必须分别标出【第1段】【第2段】【第3段】');
  cleanup?.();
});

console.log('\n[4/5] 任务 3：核心实词独立通道（省 Token / 仅收词句卡 / 不入精读库 / Day 0 & Day 1 边界）');

await test('buildClassicalPointsPrompt + parseClassicalPointsResponse + saveClassicalPointsOnly 独立运行且严守 Day 0/Day 1 调度边界', async () => {
  const ptsPrompt = buildClassicalPointsPrompt(JIEJI_RAW);
  const noApiPtsPrompt = buildNoApiPromptForTab('classical', JIEJI_RAW, { mode: 'points' });
  assert.equal(ptsPrompt, noApiPtsPrompt, '录入处 API 与免 API 实词抽取必须共用 buildClassicalPointsPrompt');

  assert.ok(ptsPrompt.includes('4~8 个'), '实词 Prompt 应明确限定 4~8 个核心点');
  assert.ok(ptsPrompt.includes('人名') && ptsPrompt.includes('地名') && ptsPrompt.includes('年号') && ptsPrompt.includes('官职'), '实词 Prompt 必须禁抽专名');
  assert.equal(ptsPrompt.includes('"graph"') || ptsPrompt.includes('"highlights"') || ptsPrompt.includes('"structureType"'), false, '实词 Prompt 严禁附带结构图与段落高亮以节省 Token');

  // 模拟返回包含 1 个白区专名（太守）+ 4 个有效考点
  const pointsJson = JSON.stringify({
    materials: [
      {
        label: '全文',
        title: '《州县提纲·洁己》',
        source: '陈襄',
        points: [
          { term: '太守', category: 'shici', sentence: '太守居官', meaning: '郡守官职', misconception: '白区专名应被过滤' },
          { term: '盍', category: 'xuci', sentence: '盍思人生贫富，固有定分', meaning: '何不、为什么不', misconception: '易漏译反问语气' },
          { term: '定分', category: 'shici', sentence: '固有定分，越分过取', meaning: '既定的本分与限度', misconception: '非现代“分数”' },
          { term: '贪墨', category: 'shici', sentence: '一陷贪墨，终身不可洗濯', meaning: '贪污受贿', misconception: '墨指不洁、贪赃' },
          { term: '善', category: 'huoyong', sentence: '终不能以善其后', meaning: '形容词使动用法，使……善终', misconception: '易误按“善良”直译' },
        ],
      },
    ],
  });

  const parsedPts = parseClassicalPointsResponse(pointsJson, JIEJI_RAW);
  assert.equal(parsedPts.ok, true);
  assert.equal(parsedPts.data.points.length, 4, '应滤除白区专名「太守」，保留 4 个有效核心考点');
  assert.equal(parsedPts.data.points.some((p) => p.term === '太守'), false);
  assert.equal(parsedPts.data.materials[0].structure, null, '实词通道绝不生成精读结构');
  assert.equal(parsedPts.data.materials[0].includeInLibrary, false, '实词通道绝不入精读库');

  const passagesBefore = (await db.getAll('passages')).length;
  const now = Date.now();
  const savedPts = await saveClassicalPointsOnly(parsedPts.data.points, {
    sourceTitle: '《州县提纲·洁己》',
    source: '陈襄',
    now,
  });
  const passagesAfter = (await db.getAll('passages')).length;
  assert.equal(passagesAfter, passagesBefore, '核心实词独立入库绝不写入 passages 精读库');
  assert.equal(savedPts.length, 4);
  for (const pt of savedPts) {
    assert.equal(pt.passageId, '');
    assert.equal(pt.day0Done, false, 'Day 0 新收词句卡必须进当天快刷');
    assert.equal(pt.nextDue, startOfDay(now) + DAY, '第 1 轮必须严格为次日 (+1 天)');
  }

  const allPts = await db.getAll('classicalPoints');
  const todayQ = buildTodayFlashQueues({ cards: [], problems: [], classicalPoints: allPts, now });
  const memQ = buildFourRoundMemoryQueues({ cards: [], problems: [], classicalPoints: allPts, now });
  assert.ok(todayQ.chinese.some((x) => x.pt.term === '贪墨'), '新收词句卡当天进「当天快刷」');
  assert.equal(memQ.chinese.some((x) => x.pt.term === '贪墨'), false, 'Day 0 新收词句卡当天绝不进 4 轮记忆队列');

  // 核验录入台双独立操作与双模式免 API 助手 UI 接线
  const qcSrc = read('src/components/quick-capture-modal.js');
  const modesSrc = read('src/core/classical-capture-modes.js');
  assert.ok(modesSrc.includes('AI 结构分析（生成网图入精读）') && qcSrc.includes('qc-cl-ai-run') && qcSrc.includes('qc-cl-parse-structure'));
  assert.ok(modesSrc.includes('AI 抽核心实词（仅收词句卡）') && qcSrc.includes('qc-cl-parse-vocab'));
  assert.ok(qcSrc.includes('结构网图 Prompt') && qcSrc.includes('核心实词 Prompt') && qcSrc.includes('qc-cl-noapi-mode-switch'));
  assert.ok(qcSrc.includes('parseClassicalStructureResponse') && qcSrc.includes('parseClassicalPointsResponse'));
  assert.equal(qcSrc.includes('buildClassicalCapturePrompt'), false, '录入台必须彻底废弃旧版捆绑 Prompt');
});

console.log('\n[5/5] 任务 2.4：节选标题防串篇（《琴说》不被上方《送杨寘序》覆盖）+ 红线核验');

await test('本篇文末有「选自欧阳修《琴说》」时标题精准取《琴说》，绝不被上方《送杨寘序》覆盖', () => {
  // 场景 A：上方残留上一篇出处行（选自欧阳修《送杨寘序》）
  const caseA = [
    '（选自欧阳修《送杨寘序》）',
    '',
    '予尝有幽忧之疾，退而闲居，不能治也。既而学琴于友人，受宫声数引，久而乐之，不知其疾之在体也。',
    '琴之为技小矣。及其至也，喜怒哀乐，动人必深。',
    '（选自欧阳修《琴说》，有删改）',
  ].join('\n');
  assert.equal(extractCleanChineseTitle(caseA), '《琴说》', '场景 A 必须优先取本篇文末《琴说》');

  // 场景 B：上方残留上一篇裸书名标题《送杨寘序》
  const caseB = [
    '《送杨寘序》',
    '予尝有幽忧之疾，退而闲居，不能治也。既而学琴于友人。',
    '选自欧阳修《琴说》',
  ].join('\n');
  assert.equal(extractCleanChineseTitle(caseB), '《琴说》', '场景 B 不得被上方残留《送杨寘序》覆盖');

  // 场景 C：上方残留 ### 送杨寘序 + 材料二：
  const caseC = [
    '### 送杨寘序',
    '（选自欧阳修《送杨寘序》）',
    '材料二：',
    '予尝有幽忧之疾，退而闲居，不能治也。',
    '（选自欧阳修《琴说》，有删改）',
  ].join('\n');
  assert.equal(extractCleanChineseTitle(caseC), '《琴说》', '场景 C 必须跨过残留头准确取《琴说》');

  // 场景 D：真实书库 P174-175 拆分材料二，标题必须精确为《琴说》而非「欧阳修《琴说》，有删改」
  const books = JSON.parse(read('assets/bank/full_md_books.json'));
  const cnBook = books.find((b) => b.subject === 'chinese');
  const p175Entry = listEntriesInRange(cnBook, 175, 175).find((e) => e.kind === 'passage');
  const pay175 = extractChineseEntryPayload(cnBook, p175Entry);
  assert.equal(pay175.ok, true);
  assert.equal(pay175.materials.length, 2);
  assert.equal(pay175.materials[0].title, '《相国寺维摩院听琴序》');
  assert.equal(pay175.materials[1].title, '《琴说》', '真实书库 P175 材料二标题必须精准提取为《琴说》');

  // 场景 E：有独立主标题的现代文（如《左镰（节选）》）仍正常取主标题
  const modernWithSource = [
    '### 左镰（节选）',
    '张炜',
    '打铁的火光在暮色里一跳一跳，老铁匠把通红的铁胚摁在砧子上。',
    '（选自《十月》）',
  ].join('\n');
  assert.equal(extractCleanChineseTitle(modernWithSource), '左镰（节选）', '独立主标题《左镰（节选）》不受影响');
  assert.equal(
    extractChinesePassageTitle({
      proseLines: [{ isHeading: false, clean: '（选自欧阳修《送杨寘序》）' }, { isHeading: false, clean: '予尝有幽忧之疾……' }, { isHeading: false, clean: '（选自欧阳修《琴说》）' }],
      pureLines: ['（选自欧阳修《送杨寘序》）', '予尝有幽忧之疾……', '（选自欧阳修《琴说》）'],
    }),
    '《琴说》'
  );
});

await test('红线核验：full_md_books.json SHA256 与 614 张原图未变动', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'));
  const sha = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgs = fs.readdirSync(path.join(ROOT, 'assets/bank/images')).filter((f) => f.endsWith('.webp'));
  assert.equal(imgs.length, 614);
});

console.log(`\n通过 ${passed} 项 V2.3 全量验收测试`);
