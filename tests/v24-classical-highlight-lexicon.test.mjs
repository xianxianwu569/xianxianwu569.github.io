/**
 * V2.3.1 文言文精读室封闭标签词典 + 多论据全覆盖 + 逻辑词短词裁剪 + 网图宽度自适应 验收测试
 *
 * 覆盖：
 * 1. 4 个并列史例（含 OCR 异常空格）生成 4 条独立「论据·史例」高亮且全部在原文正确渲染；
 * 2. 模拟 AI 返回整句长句作为 logicWord（"虽然，不可不审察也" + "逻辑词·转折入理"）时，
 *    解析器自动裁剪为「虽然」并归一化标签为「逻辑词·转折」；
 * 3. 网图容器与并列标签自适应宽度无硬编码溢出。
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
globalThis.document = { createElement: () => ({}), body: {}, querySelector: () => null };

await import('../src/core/db.js');

const {
  segmentClassicalPhysicalParagraphs,
  buildClassicalStructurePrompt,
  parseClassicalStructureResponse,
  recalibrateParagraphHighlights,
  renderClassicalKnowledgeGraphHtml,
  matchHighlightSpans,
} = await import('../src/core/chinese-study.js');
const {
  CLASSICAL_LOGIC_WORDS,
  CLASSICAL_SKELETON_BADGES,
  CLASSICAL_STANDARD_BADGES,
  normalizeClassicalBadge,
  extractClassicalLogicWord,
} = await import('../src/core/taxonomy-dictionary.js');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log('\n[1/4] 任务 1：封闭标签词典（逻辑词 7 类 + 骨架 11 类白名单）');

await test('逻辑词标准集合严格 7 类，标签口径全站唯一', () => {
  assert.equal(CLASSICAL_LOGIC_WORDS.length, 7, '逻辑词必须恰好 7 类');
  const labels = CLASSICAL_LOGIC_WORDS.map((l) => l.label);
  for (const want of ['逻辑词·因果', '逻辑词·转折', '逻辑词·递进', '逻辑词·假设', '逻辑词·对比', '逻辑词·设问', '逻辑词·归结']) {
    assert.ok(labels.includes(want), `缺少标准逻辑词标签 ${want}`);
  }
});

await test('骨架标签白名单覆盖论点/论据/论证方法全部标准项', () => {
  const labels = CLASSICAL_SKELETON_BADGES.map((b) => b.label);
  for (const want of ['总论点', '分论点', '归结警示', '论据·史例', '论据·事例', '论据·引证', '论证·对比', '论证·比喻', '论证·假设', '论证·道理', '论证·类比']) {
    assert.ok(labels.includes(want), `缺少标准骨架标签 ${want}`);
  }
  assert.equal(CLASSICAL_STANDARD_BADGES.length, 18, '标准白名单应恰好 18 项（7 逻辑词 + 11 骨架）');
});

await test('典型逻辑标志词（故/然则/向使/故曰等）能被提取为 1~4 字短词', () => {
  assert.deepEqual(extractClassicalLogicWord('虽然，不可不审察也'), { word: '虽然', label: '逻辑词·转折' });
  assert.deepEqual(extractClassicalLogicWord('然则诸侯之地有限'), { word: '然则', label: '逻辑词·转折' });
  assert.deepEqual(extractClassicalLogicWord('故不战而强弱胜负已判矣'), { word: '故', label: '逻辑词·因果' });
  assert.deepEqual(extractClassicalLogicWord('向使三国各爱其地'), { word: '向使', label: '逻辑词·假设' });
  assert.deepEqual(extractClassicalLogicWord('故曰：弊在赂秦也'), { word: '故曰', label: '逻辑词·归结' });
  assert.equal(extractClassicalLogicWord('此皆取之无道者也'), null, '不含标志词时应返回 null');
});

await test('非标准徽章自动归并到标准白名单', () => {
  assert.equal(normalizeClassicalBadge('逻辑词·转折入理'), '逻辑词·转折');
  assert.equal(normalizeClassicalBadge('论据·反覆复请'), '论据·事例');
  assert.equal(normalizeClassicalBadge('论证·正反对比'), '论证·对比');
  assert.equal(normalizeClassicalBadge('逻辑词·因果推演'), '逻辑词·因果');
  assert.equal(normalizeClassicalBadge('总论点'), '总论点', '标准标签原样保留');
  assert.equal(normalizeClassicalBadge('逻辑词·转折'), '逻辑词·转折', '标准逻辑词原样保留');
});

console.log('\n[2/4] 任务 2+3：Prompt 铁律注入 + 解析层硬纠偏兜底');

await test('结构 Prompt 注入「多论据全覆盖 + 逻辑词短词 + 封闭标签」铁律', () => {
  const prompt = buildClassicalStructurePrompt('臣闻求木之长者，必固其根本。\n源不深而望流之远，根不固而求木之长。', { structureType: 'total_parallel' });
  assert.ok(prompt.includes('并列多论据'), 'Prompt 必须注入多论据全覆盖铁律');
  assert.ok(prompt.includes('严禁只标第 1 个当代表'), 'Prompt 必须禁止只标第一个当代表');
  assert.ok(prompt.includes('逻辑词·因果') && prompt.includes('逻辑词·转折') && prompt.includes('逻辑词·归结'), 'Prompt 必须注入 7 类逻辑词封闭标签');
  assert.ok(prompt.includes('论据·史例') && prompt.includes('论据·事例') && prompt.includes('论据·引证'), 'Prompt 必须注入 3 类论据标签');
  assert.ok(prompt.includes('论证·对比') && prompt.includes('论证·比喻') && prompt.includes('论证·类比'), 'Prompt 必须注入 5 类论证方法标签');
  assert.ok(prompt.includes('1～4 字'), 'Prompt 必须要求逻辑词仅截取 1~4 字');
  assert.ok(prompt.includes('严禁自造'), 'Prompt 必须禁止自造非标准标签');
});

await test('4 个并列史例（含 OCR 异常空格）→ 4 条独立「论据·史例」高亮且全部精准渲染', () => {
  const phys = ['昔者纣以暴亡，桀以虐亡，幽厉以昏亡，陈后主以荒亡。'];
  const raw = [{
    paraIndex: 1,
    highlights: [
      { quote: '纣以暴亡', category: 'evidence', badge: '论据·史例' },
      { quote: '桀以虐亡', category: 'evidence', badge: '论据·史例' },
      { quote: '幽厉以昏亡', category: 'evidence', badge: '论据·史例' },
      { quote: '陈后主以荒亡', category: 'evidence', badge: '论据·史例' },
    ],
  }];
  const r = recalibrateParagraphHighlights(raw, phys);
  assert.equal(r[0].highlights.length, 4, '必须保留 4 条独立论据高亮，不得吞并');
  assert.deepEqual(r[0].highlights.map((h) => h.quote), ['纣以暴亡', '桀以虐亡', '幽厉以昏亡', '陈后主以荒亡']);

  // OCR 异常空格场景：原文带异常空格，仍能逐条精准反映射渲染
  const physOcr = ['昔者纣 以暴 亡，桀以虐亡，幽 厉以昏 亡，陈后主以荒亡。'];
  const spans = matchHighlightSpans(physOcr[0], [
    { quote: '纣以暴亡', category: 'evidence', badge: '论据·史例' },
    { quote: '桀以虐亡', category: 'evidence', badge: '论据·史例' },
    { quote: '幽厉以昏亡', category: 'evidence', badge: '论据·史例' },
    { quote: '陈后主以荒亡', category: 'evidence', badge: '论据·史例' },
  ]);
  const hlCount = spans.filter((t) => t.kind === 'highlight').length;
  assert.equal(hlCount, 4, `OCR 空格下 4 条论据应全部命中，实得 ${hlCount} 条`);
});

await test('整句 logicWord 自动裁剪为「虽然」并归一化标签为「逻辑词·转折」', () => {
  const phys = ['虽然，不可不审察也。', '夫祸患常积于忽微，而智勇多困于所溺。'];
  const raw = [{
    paraIndex: 1,
    highlights: [{ quote: '虽然，不可不审察也', category: 'logicWord', badge: '逻辑词·转折入理' }],
  }];
  const r = recalibrateParagraphHighlights(raw, phys);
  assert.equal(r[0].highlights.length, 1, '整句逻辑词必须被裁剪为 1 条，而非丢弃');
  assert.equal(r[0].highlights[0].quote, '虽然', 'quote 必须裁剪为「虽然」');
  assert.equal(r[0].highlights[0].badge, '逻辑词·转折', 'badge 必须归一化为「逻辑词·转折」');
});

await test('不含任何标志词的整句 logicWord 被安全丢弃，绝不整句变蓝', () => {
  const phys = ['此皆取之无道者也。'];
  const raw = [{ paraIndex: 1, highlights: [{ quote: '此皆取之无道者也', category: 'logicWord', badge: '逻辑词·转折' }] }];
  const r = recalibrateParagraphHighlights(raw, phys);
  assert.equal(r[0].highlights.length, 0, '无标志词的整句 logicWord 必须被丢弃');
});

await test('parseClassicalStructureResponse 端到端：整句逻辑词裁剪 + 徽章归并同时生效', () => {
  const phys = ['虽然，不可不审察也。故曰：弊在赂秦也。'];
  const aiJson = JSON.stringify({
    materials: [{
      label: '全文',
      title: '《测试篇》',
      source: '测试',
      isArgumentative: true,
      structureType: 'total_parallel',
      paragraphs: [{
        paraIndex: 1,
        highlights: [
          { quote: '虽然，不可不审察也', category: 'logicWord', badge: '逻辑词·转折入理' },
          { quote: '故曰：弊在赂秦也', category: 'logicWord', badge: '逻辑词·因果' },
        ],
      }],
      graph: {
        layout: 'total_parallel',
        nodes: [
          { id: 'n1', paraIndex: 1, role: '总论点', title: '弊在赂秦', summary: '开篇立论', tone: 'green', row: 0, col: 0 },
        ],
        edges: [],
      },
    }],
  });
  const parsed = parseClassicalStructureResponse(aiJson, phys);
  assert.equal(parsed.ok, true, '解析必须成功');
  const hls = parsed.data.paragraphs[0].highlights;
  const lw = hls.filter((h) => h.category === 'logicWord');
  assert.equal(lw.length, 2, '两条逻辑词都应保留');
  assert.ok(lw.some((h) => h.quote === '虽然' && h.badge === '逻辑词·转折'), '第一条裁剪为「虽然」+「逻辑词·转折」');
  assert.ok(lw.some((h) => h.quote === '故曰' && h.badge === '逻辑词·归结'), '第二条「故曰」应归并为「逻辑词·归结」而非「逻辑词·因果」');
});

console.log('\n[3/4] 任务 4：网图容器与并列标签自适应宽度');

await test('网图渲染不含写死超宽 min-width，节点与并列胶囊自适应', () => {
  const graph = {
    layout: 'contrast',
    nodes: [
      { id: 'n1', paraIndex: 1, role: '正面立证', title: '正面：先王之道', summary: '以先王之道立证。', tone: 'green', row: 0, col: 0 },
      { id: 'n2', paraIndex: 2, role: '正面分论', title: '正面立证维度', summary: '正面论证维度一。', tone: 'amber', row: 1, col: 0 },
      { id: 'n3', paraIndex: 3, role: '反面分论', title: '反面反证维度', summary: '反面论证维度二。', tone: 'amber', row: 1, col: 1 },
      { id: 'n4', paraIndex: 4, role: '因果归结', title: '因果落差归结', summary: '对照后因果落差。', tone: 'green', row: 2, col: 0 },
    ],
    edges: [
      { from: 'n1', to: 'n2', relation: '总分', style: 'solid' },
      { from: 'n1', to: 'n3', relation: '总分', style: 'solid' },
      { from: 'n2', to: 'n3', relation: '对比', style: 'dashed' },
      { from: 'n2', to: 'n4', relation: '因果推演', style: 'solid' },
      { from: 'n3', to: 'n4', relation: '因果推演', style: 'solid' },
    ],
  };
  const html = renderClassicalKnowledgeGraphHtml(graph, 'contrast');
  assert.ok(html.includes('cn-kg-row is-multi'), '并列/对比节点应渲染为 is-multi 行');
  assert.ok(html.includes('cn-graph-h-edge'), '并列/对比应有横向虚线连线');
  assert.ok(html.includes('对比'), '并列/对比关系标签应存在');
  assert.ok(html.includes('cols-2'), '两列并列应有 cols-2 标记');
});

await test('网图 CSS 不含写死超宽 min-width，节点/行/胶囊可收缩', () => {
  const css = read('assets/css/chinese-study.css');
  // 网图容器与行必须带 min-width: 0 以允许收缩（根治右边缘裁切）
  assert.ok(/\.cn-kg-graph-host\s*\{[^}]*min-width:\s*0/.test(css), '.cn-kg-graph-host 必须含 min-width: 0');
  assert.ok(/\.cn-kg-board\s*\{[^}]*min-width:\s*0/.test(css), '.cn-kg-board 必须含 min-width: 0');
  assert.ok(/\.cn-kg-row\s*\{[^}]*min-width:\s*0/.test(css), '.cn-kg-row 必须含 min-width: 0');
  assert.ok(/\.cn-kg-node\s*\{[^}]*min-width:\s*0/.test(css), '.cn-kg-node 必须含 min-width: 0');
  // 横向连线胶囊不得写死超宽，必须允许收缩
  assert.ok(/\.cn-kg-h-edge\s*\{[^}]*min-width:\s*0/.test(css), '.cn-kg-h-edge 不得写死超宽 min-width');
});

console.log('\n[4/4] 红线核验');

await test('红线核验：full_md_books.json SHA256 与 614 张原图未变动', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'));
  const sha = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgs = fs.readdirSync(path.join(ROOT, 'assets/bank/images')).filter((f) => f.endsWith('.webp'));
  assert.equal(imgs.length, 614);
});

console.log(`\n通过 ${passed} 项 V2.3.1 封闭标签词典与高亮纠偏验收测试`);
