/**
 * V2.0 Batch 2/3 — 语文内核重铸验收测试
 *
 * 覆盖：
 * 1. 文言文统一三体裁反套路 Prompt（套话黑名单 + 专名禁抽 + 语境义 + 严格 JSON Schema）
 * 2. 文言文真实语义有向图（argumentGraph 动态 SVG 拓扑布局 + 语义关系标签 + 无数据空态 + 弹性层卡隐藏 null）
 * 3. 现代文重构（R1~R9 + 9 大母题与情感色谱禁答“热爱自然” + 孙绍振三步还原 + 好反常三判据 + 套话黑名单）
 * 4. 现代文阅读十类错因 A~J 复盘统计、盲读覆盖率计算、旧批注兼容与 UI 接线
 * 5. 红线校验：full_md_books.json SHA256 与 614 张原图完好无损
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  CLASSICAL_CLICHE_BLACKLIST,
  CLASSICAL_GRAPH_RELATIONS,
  buildClassicalPrompt,
  parseClassicalJSON,
} from '../src/core/classical.js';
import {
  READING_ANOMALIES,
  MODERN_THEMES,
  EMOTION_SPECTRUM,
  DELIVERY_FAULTS,
  MODERN_CLICHE_BLACKLIST,
  detectClassicalCliches,
  detectModernCliches,
  buildClassicalCapturePrompt,
  parseClassicalDiagnosisJson,
  normalizeArgumentGraph,
  buildDirectedArgumentGraphSvg,
  buildClassicalArgumentFlow,
  normalizeModernAnnotation,
  getEmotionWarningForTheme,
  createModernEssay,
  computeModernBlindCoverage,
  recordModernReadingFault,
  summarizeModernReadingFaults,
  buildModernPreScreenPrompt,
  parseModernScreenJson,
} from '../src/core/chinese-study.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log('[1] 文言文：三体裁反套路统一 Prompt + 真实语义有向图 + 弹性层卡');

await test('文言文 Prompt 彻底收编统一：5 大论证结构 + 套话黑名单 + 专名禁抽 + 语境义 + 严格 V2.1 JSON Schema', () => {
  const sample = '六国破灭，非兵不利，战不善，弊在赂秦。';
  const p1 = buildClassicalPrompt(sample);
  const p2 = buildClassicalCapturePrompt(sample);
  assert.equal(p1, p2, 'buildClassicalCapturePrompt 必须直接收编复用 buildClassicalPrompt');

  // 5 大论证结构与专属框架
  for (const [k, name] of [
    ['total_parallel', '总分并列'],
    ['refute_establish', '破立结合'],
    ['contrast', '正反对比'],
    ['story_to_reason', '借事寓理'],
    ['progressive', '层进推因'],
  ]) {
    assert.ok(p1.includes(k) && p1.includes(name), `Prompt 应包含 5 大论证结构 ${k}（${name}）`);
  }

  // 套话黑名单全部注入 Prompt
  for (const cliché of ['开篇定调', '承上启下', '深化主旨', '首尾呼应', '层层递进', '凸显形象', '引出下文', '总结全文', '交代背景']) {
    assert.ok(CLASSICAL_CLICHE_BLACKLIST.includes(cliché), `黑名单应包含「${cliché}」`);
    assert.ok(p1.includes(cliché), `文言 Prompt 应明文禁止「${cliché}」`);
  }
  assert.deepEqual(detectClassicalCliches('此段开篇定调，承上启下，凸显形象'), ['开篇定调', '承上启下', '凸显形象']);

  // 专名禁抽 + 语境义 + 核心 V2.2 JSON 字段
  assert.ok(p1.includes('人名') && p1.includes('地名') && p1.includes('年号') && p1.includes('官职'));
  assert.ok(p1.includes('语境义'));
  for (const key of ['"structureType"', '"paragraphs"', '"highlights"', '"graph"', '"nodes"', '"edges"', '"points"']) {
    assert.ok(p1.includes(key), `文言 Prompt JSON Schema 应包含 ${key}`);
  }
  for (const rel of ['因果', '转折', '递进', '对比', '并列', '映衬', '伏笔']) {
    assert.ok(CLASSICAL_GRAPH_RELATIONS.includes(rel), `关系枚举应包含「${rel}」`);
  }
});

await test('文言文 V2.0 JSON 解析：保留 layers（hooks/pitfalls 为 null 不伪造）、argumentGraph、clicheWarnings', () => {
  const sampleJson = JSON.stringify({
    title: '《岳飞传（节选）》',
    source: '《宋史》',
    genre: 'biography',
    summary: '以私德清廉衬公忠克敌，借拒绝营宅显其以国为先',
    flowChain: ['治军严明立威', '辞宅明志拒私', '力主北伐显忠'],
    layers: [
      {
        title: '严纪恤民',
        core: '以冻死不拆屋立军纪底线',
        sentenceLogic: '先写“冻死不拆屋”之严，再以“然”字急转写士卒感德',
        hooks: '与后文百姓携粮犒军构成因果照应',
        pitfalls: null,
        sentences: [
          { text: '卒有取民麻一缕以束刍者，立斩以徇。', role: 'thesis', label: '立纪铁律' },
        ],
      },
      {
        title: '辞宅明志',
        core: '拒朝廷赐第，明言敌未灭何以家为',
        sentenceLogic: '借“上欲为飞营第”起问，以“敌未灭”反诘硬收',
        hooks: null,
        pitfalls: '“第”为大宅院，非次第；主语在“辞曰”前承前省去“飞”',
        sentences: [],
      },
    ],
    argumentGraph: {
      nodes: [
        { id: 'n1', label: '严纪恤民', type: 'cause', layerIndex: 0 },
        { id: 'n2', label: '辞宅明志', type: 'turn', layerIndex: 1 },
        { id: 'n3', label: '公忠大节', type: 'conclusion', layerIndex: 1 },
      ],
      edges: [
        { from: 'n1', to: 'n2', relation: '递进' },
        { from: 'n2', to: 'n3', relation: '因果' },
      ],
    },
    points: [
      { category: 'shici', term: '徇', sentence: '立斩以徇。', meaning: '示众', misconception: '易误作徇私' },
      { category: 'shici', term: '第', sentence: '上欲为飞营第。', meaning: '大宅院', misconception: '易误作门第/次第' },
    ],
  });

  const diag = parseClassicalDiagnosisJson(sampleJson);
  assert.equal(diag.ok, true);
  assert.equal(diag.data.genre, 'biography');
  assert.equal(diag.data.flowChain.length, 3);
  assert.equal(diag.data.layers.length, 2);
  assert.equal(diag.data.layers[0].pitfalls, null, 'hooks/pitfalls 为 null 时必须保持 null');
  assert.equal(diag.data.layers[1].hooks, null);
  assert.equal(diag.data.argumentGraph.nodes.length, 3);
  assert.equal(diag.data.argumentGraph.edges.length, 2);
  assert.equal(diag.data.argumentGraph.edges[0].relation, '递进');
  assert.equal(diag.data.clicheWarnings.length, 0);

  const classicalParsed = parseClassicalJSON(sampleJson);
  assert.equal(classicalParsed.ok, true);
  assert.equal(classicalParsed.data.genre, 'biography');
  assert.equal(classicalParsed.data.argumentGraph.edges[1].relation, '因果');
  assert.equal(classicalParsed.data.layers[0].title, '严纪恤民');
});

await test('文言文动态语义有向图：真实 SVG 有向边 + 关系标签；无 argumentGraph 时诚实空态不画假树', () => {
  // 无图时返回空态
  const emptyFlow = buildClassicalArgumentFlow({ title: '无图篇目', rawText: '第一段。\n\n第二段。\n\n第三段。' }, ['第一段。', '第二段。', '第三段。']);
  assert.equal(emptyFlow.hasGraph, false);
  assert.equal(emptyFlow.hasStructure, false);
  assert.equal(emptyFlow.graphSvg, '');
  assert.equal(normalizeArgumentGraph(null), null);

  // 有真实 argumentGraph 时生成动态拓扑 SVG，带箭头 marker 与中文语义关系标签
  const graph = normalizeArgumentGraph({
    nodes: [
      { id: 'a', label: '六国弊在赂秦', type: 'thesis', layerIndex: 0 },
      { id: 'b', label: '赂者力亏', type: 'evidence', layerIndex: 1 },
      { id: 'c', label: '不赂者失援', type: 'turn', layerIndex: 2 },
      { id: 'd', label: '讽谏北宋勿苟安', type: 'conclusion', layerIndex: 3 },
    ],
    edges: [
      { from: 'a', to: 'b', relation: '因果' },
      { from: 'b', to: 'c', relation: '转折' },
      { from: 'c', to: 'd', relation: '映衬' },
    ],
  });
  const svg = buildDirectedArgumentGraphSvg(graph);
  assert.ok(svg.includes('<svg') && svg.includes('cn-argument-graph-svg'));
  assert.ok(svg.includes('marker-end="url(#cn-dag-arrow)"'), '必须包含有向箭头连线');
  assert.ok(svg.includes('因果') && svg.includes('转折') && svg.includes('映衬'), '边上必须标注真实语义关系');
  assert.ok(svg.includes('六国弊在赂秦') && svg.includes('讽谏北宋勿苟安'), '节点必须渲染真实标签');
  assert.ok(svg.includes('data-layer-idx="0"') && svg.includes('data-layer-idx="3"'), '节点必须携带 layerIndex 供点击联动');

  const withFlow = buildClassicalArgumentFlow({ genre: 'argument', argumentGraph: graph, flowChain: ['破题', '分层', '讽谏'] }, ['p1', 'p2']);
  assert.equal(withFlow.hasGraph, true);
  assert.equal(withFlow.hasStructure, true);
  assert.ok(withFlow.graphSvg.includes('cn-argument-graph-svg'));
});

await test('文言文 UI 改造核验：彻底移除写死三图函数与生造黑话，改为单一联动结构网图并向后兼容动态语义图', () => {
  const studySrc = read('src/views/read/study-room.js');
  assert.equal(studySrc.includes('buildTreeForkSvg'), false);
  assert.equal(studySrc.includes('buildTreeConvergeSvg'), false);
  assert.equal(studySrc.includes('buildTreeDownSvg'), false);
  assert.ok(studySrc.includes('flow.knowledgeGraphHtml') && studySrc.includes('flow.graphSvg'), '须渲染 V2.2 知识网图并向后兼容旧版 flow.graphSvg');
  assert.ok(studySrc.includes('cn-dag-wrap') && studySrc.includes('cn-dag-legend'));
  assert.equal(studySrc.includes('排雷'), false, 'V2.2 精读页彻底清除生造词「排雷」');
  assert.equal(studySrc.includes('前后钩子'), false, 'V2.2 精读页彻底清除生造词「前后钩子」');
  assert.equal(studySrc.includes('句间咬合'), false, 'V2.2 精读页彻底清除生造词「句间咬合」');
});

console.log('[2] 现代文：九类反常 + 孙绍振三步 + 好反常三判据 + 9 母题情感色谱 + A~J 十类错因');

await test('现代文 Prompt 重写验收：注入 R1~R9、9 母题、情感色谱（禁答热爱自然）、三步还原、三判据、套话黑名单', () => {
  const prompt = buildModernPreScreenPrompt('秋风把屋檐上的瓦片吹得像老人干瘦的肋骨一样响。');
  // R1~R9 全部注入
  for (const r of READING_ANOMALIES) {
    assert.ok(prompt.includes(r.code) && prompt.includes(r.name), `Prompt 应包含 ${r.code} ${r.name}`);
  }
  // 9 大母题 + 情感色谱 + 严禁答热爱自然
  for (const t of MODERN_THEMES) {
    assert.ok(prompt.includes(t.name), `Prompt 应包含母题「${t.name}」`);
  }
  for (const e of EMOTION_SPECTRUM) {
    assert.ok(prompt.includes(e.axis), `Prompt 应包含情感色谱轴「${e.axis}」`);
  }
  assert.ok(prompt.includes('热爱自然'), 'Prompt 必须明文警示严禁把人与自然答成热爱自然');
  // 孙绍振三步 + 好反常三判据 + 命题偏好三检
  for (const kw of ['孙绍振还原法', '替换', '对比', '命名', '就近取譬', '拿掉有损失', '三层不重复', '命题偏好']) {
    assert.ok(prompt.includes(kw), `Prompt 应包含「${kw}」`);
  }
  // 套话黑名单
  for (const cliché of ['生动形象', '栩栩如生', '淋漓尽致', '入木三分', '跃然纸上', '渲染气氛', '深化主旨']) {
    assert.ok(MODERN_CLICHE_BLACKLIST.includes(cliché));
    assert.ok(prompt.includes(cliché), `现代文 Prompt 应明文禁止「${cliché}」`);
  }
  assert.deepEqual(detectModernCliches('生动形象地渲染气氛，深化主旨'), ['生动形象', '渲染气氛', '深化主旨']);
});

await test('现代文数据结构与解析：V2.0 结构化对象 JSON + 旧数组兼容 + 旧 comment 兼容 + 好反常三判据自动标星', () => {
  // 旧批注兼容
  const legacy = normalizeModernAnnotation({ quote: '老屋的门槛低得像叹息', plainRewrite: '老屋门槛很低', comment: '把空间高度转成时间损耗的叹息' });
  assert.equal(legacy.lossContrast, '把空间高度转成时间损耗的叹息');
  assert.equal(legacy.comment, '把空间高度转成时间损耗的叹息');
  assert.equal(legacy.isHighValue, false);

  // V2.0 对象 JSON 解析
  const v2Json = JSON.stringify({
    themeId: 'T4',
    themeName: '自然物候与生命观照',
    emotionAxis: '眷恋与失落',
    emotionShade: '物是人非的怅惘与时间敬畏',
    emotionWarning: '严禁把本篇人与自然答成“热爱自然”',
    annotations: [
      {
        quote: '秋风把屋檐上的瓦片吹得像老人干瘦的肋骨一样响',
        kind: 'anomaly',
        anomalyCode: 'R1',
        plainRewrite: '秋风把屋顶瓦片吹得哗哗响',
        lossContrast: '去掉了老屋与人体的衰老同构，只剩普通听觉描写，丢了时间侵蚀的痛感',
        naming: '以衰老躯体通感化老宅的物候衰减',
        threeCriteriaCheck: {
          nearMetaphor: '瓦片排列与老人肋骨均来自眼前老宅生活现场',
          lossIfRemoved: '删去后“老屋将朽”的苍凉核心完全断裂',
          threeLayers: '听觉响动→老宅衰老意象→故园消逝的克制哀悼，三层递进不重复',
        },
      },
    ],
  });

  const parsed = parseModernScreenJson(v2Json);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.theme.id, 'T4');
  assert.equal(parsed.data.theme.name, '自然物候与生命观照');
  assert.equal(parsed.data.emotionSpectrum.axis, '眷恋与失落');
  assert.equal(parsed.data.annotations.length, 1);
  assert.equal(parsed.data.annotations[0].anomalyCode, 'R1');
  assert.equal(parsed.data.annotations[0].anomalyName, '搭配反常', '前端标签统一为极简纯中文，不再带单字代号或 R1~R9 前缀');
  assert.equal(parsed.data.annotations[0].isHighValue, true, '满足好反常三判据必须自动标为 ★ 高价值妙句');
  assert.equal(parsed.data.clicheWarnings.length, 0);

  // 旧版数组 JSON 同样兼容
  const legacyArr = parseModernScreenJson(JSON.stringify([{ quote: '风声很冷', plainRewrite: '天很冷', comment: '生动形象' }]));
  assert.equal(legacyArr.ok, true);
  assert.equal(legacyArr.data.annotations.length, 1);
  assert.deepEqual(legacyArr.data.clicheWarnings, ['生动形象']);

  // 母题禁忌预警
  const warn = getEmotionWarningForTheme({ id: 'T4', name: '自然物候与生命观照' });
  assert.ok(warn.includes('热爱自然'), '自然母题必须弹出禁答“热爱自然”警告');
});

await test('现代文盲读先划句覆盖率计算 + 十类阅读错因 A~J 记录与全库汇总', () => {
  const cov = computeModernBlindCoverage([
    { quote: '屋檐上的瓦片吹得像老人干瘦的肋骨', source: 'user' },
    { quote: '秋风把屋檐上的瓦片吹得像老人干瘦的肋骨一样响', source: 'ai' },
    { quote: '另一句未被用户划到的反常表达', source: 'ai' },
  ]);
  assert.equal(cov.userCount, 1);
  assert.equal(cov.aiCount, 2);
  assert.equal(cov.matchedCount, 1);
  assert.equal(cov.coveragePct, 50);

  let essay = createModernEssay({ title: '《老宅秋风》', rawText: '第一段正文。\n\n第二段正文。' });
  essay = recordModernReadingFault(essay, { code: 'B', note: '漏看了 R1 搭配反常' });
  essay = recordModernReadingFault(essay, { code: 'H', note: '答偏到画线句以外段落' });
  essay = recordModernReadingFault(essay, { code: 'B', note: '再次漏看反常句' });
  assert.equal(essay.readingFaults.length, 3);
  assert.equal(DELIVERY_FAULTS.length, 10);

  const summary = summarizeModernReadingFaults([essay]);
  assert.equal(summary[0].code, 'B');
  assert.equal(summary[0].count, 2);
  const hStat = summary.find((x) => x.code === 'H');
  assert.equal(hStat.count, 1);
  assert.equal(hStat.name, '跑出画线范围');
});

await test('现代文精读室与录入台 UI 接线核验（母题色谱条 + 盲读覆盖率 + 三步还原 + 三判据 + A~J 错因，零残留本地初筛）', () => {
  const studySrc = read('src/views/read/study-room.js');
  for (const s of [
    'cn-mod-theme-banner',
    'cn-mod-theme-warn',
    'cn-mod-coverage-bar',
    'cn-mod-3step',
    'cn-mod-criteria',
    'cn-mod-faults-panel',
    'recordModernReadingFault',
    'summarizeModernReadingFaults',
  ]) {
    assert.ok(studySrc.includes(s), `study-room.js 现代文精读室缺少：${s}`);
  }
  // 细读卡顶栏只保留 4~5 字纯中文反常标签 + AI/自划 来源小标，多余的「★ 高价值妙句 / 命题偏好」徽章已彻底移除
  assert.equal(studySrc.includes('cn-mod-high-value'), false, '细读卡不得再渲染 ★ 高价值妙句 徽章');
  assert.equal(studySrc.includes('★ 高价值妙句 / 命题偏好'), false, '细读卡顶栏不得再出现「命题偏好」徽章文案');
  assert.ok(studySrc.includes('cn-mod-src-tag'), '细读卡顶栏应保留 AI / 自划 来源小标');
  assert.equal(studySrc.includes('cn-layer-delivery'), false, '严禁误用已废弃的 cn-layer-delivery');

  const modalSrc = read('src/components/quick-capture-modal.js');
  assert.ok(modalSrc.includes('parseModernScreenJson'), '录入台现代文工作台必须使用 parseModernScreenJson');
  assert.ok(modalSrc.includes('parsedArgumentGraph'), '录入台文言工作台必须持久化 argumentGraph');
  assert.equal(modalSrc.includes('本地初筛'), false, '录入台不得残留已删除的「本地初筛」文案');
});

console.log('[3] 红线核验');

await test('full_md_books.json SHA256 与 614 张原图完好无损', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'));
  const hash = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
  assert.equal(hash, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgDir = path.join(ROOT, 'assets/bank/images');
  const webps = fs.readdirSync(imgDir).filter((f) => f.endsWith('.webp'));
  assert.equal(webps.length, 614);
});

console.log(`通过 ${passed} 项 V2.0 Batch 2 验收断言`);
