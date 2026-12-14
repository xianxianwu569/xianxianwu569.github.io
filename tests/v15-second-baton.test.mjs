/**
 * V1.5 第二棒：核心业务与交互深度重构 —— 自动化单元测试
 *
 * 覆盖 4 大核心模块：
 * 1. 统一「智能录入工作台」：三学科切换自动匹配、经典母题开关持久化、首页全部录入入口打通
 * 2. 模型错题库 + 经典母题三步解剖 + 吸顶返回上下文恢复 + 复盘统计页 3 KPI 看板
 * 3. 语文精读室重构：材料/出处通栏眉标不占第1层、>140字长古文智能切层、白区过滤 5~8 核心考点、现代文 58%/42% 全文精读与 7 天复盘联动、旧入口统一收编与旧词卡只读归档
 * 4. 今日训练台收口：4 独立标签隔离 + 单点训练底部悬浮打印栏与 Chrome/Edge 打印防护
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

globalThis.localStorage = makeStorage();
globalThis.sessionStorage = makeStorage();

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const { db } = await import('../src/core/db.js');
await db.init();

const { saveQuickMistakeCard } = await import('../src/core/quick-capture.js');
const { normalizeMistakeCard, applyMistakeCardPatch } = await import('../src/core/mistake-card.js');
const { resolveInitialCaptureConfig } = await import('../src/components/quick-capture-modal.js');
const {
  saveBankReturnContext,
  loadBankReturnContext,
  buildBankReturnHref,
  filterModelTree,
  findClassicMasterForModel,
  buildMasterAnatomyData,
  tokenizeStemWithTranslations,
  findVariantMistakesForMaster,
} = await import('../src/core/master-anatomy.js');
const {
  parseClassicalStudyDocument,
  splitLongClassicalIntoLayers,
  buildLayeredClassicalBlocks,
  filterClassicalWhiteZoneCorePoints,
  isWhiteZoneTerm,
  deriveLayerStructureAnalysis,
  createModernEssay,
  upsertModernEssay,
  loadModernEssays,
  syncModernAnnotationToPauseNotes,
  loadPauseNotes,
} = await import('../src/core/chinese-study.js');

let pass = 0;
async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}

console.log('\n[1] 统一「智能录入工作台」与首页全入口打通');

await t('resolveInitialCaptureConfig 按入口自动选中理数 / 文言文 / 现代文及物理 / 数学', () => {
  assert.deepEqual(resolveInitialCaptureConfig({ initialMode: 'science', initialSubject: 'math', initialTab: 'A' }), {
    mode: 'science',
    subTab: 'A',
    subject: 'math',
  });
  assert.deepEqual(resolveInitialCaptureConfig({ initialMode: 'classical' }), {
    mode: 'classical',
    subTab: 'B',
    subject: 'physics',
  });
  assert.deepEqual(resolveInitialCaptureConfig({ initialSubject: 'modern' }), {
    mode: 'modern',
    subTab: 'B',
    subject: 'physics',
  });
});

await t('saveQuickMistakeCard 持久化「★ 设为本模型经典母题」开关，且首页所有录入入口直通弹窗', async () => {
  const rec = await saveQuickMistakeCard({
    subject: 'physics',
    title: '倾斜传送带滑块恰好不滑出经典母题',
    stem: '光滑水平面末端接倾角为 θ 的匀速传送带，物块滑上传送带后恰好不滑出顶端。',
    leadModel: '传送带',
    supportModels: ['受力分析', '临界条件'],
    wrongChain: '直接套用全程匀减速公式，忽略共速后静摩擦突变',
    rightChain: '先求共速位移再比 μ 与 tanθ 判断临界转向',
    triggerSignals: ['匀速传送带', '恰好不滑出'],
    isClassicMaster: true,
  });
  const card = normalizeMistakeCard(rec);
  assert.equal(card.isClassicMaster, true);

  const homeSrc = read('src/views/home.js');
  const modalSrc = read('src/components/quick-capture-modal.js');
  assert.equal(homeSrc.includes('home-intake-hub'), false, 'V1.6 首页已移除重复智能录入中枢，全站统一走顶栏 + 录入');
  assert.equal(homeSrc.includes("href: '#/read/capture'"), false, '首页不应跳去旧页');
  assert.ok(modalSrc.includes("key: 'physics'") && modalSrc.includes("key: 'math'") && modalSrc.includes("key: 'classical'") && modalSrc.includes("key: 'modern'"));
});

console.log('\n[2] 模型错题库、经典母题分步解剖、吸顶返回与复盘统计');

await t('两级模型树「仅看有题」默认隐藏 0 题空模型与空一级大类', () => {
  const tree = [
    {
      topicId: 't1',
      topicName: '力学模型',
      nodes: [
        { model: '传送带', leadCount: 2, supportCount: 0 },
        { model: '弹簧连接体', leadCount: 0, supportCount: 0 },
      ],
    },
    {
      topicId: 't2',
      topicName: '空大类',
      nodes: [{ model: '空模型', leadCount: 0, supportCount: 0 }],
    },
  ];
  const filtered = filterModelTree(tree, { onlyWithProblems: true });
  assert.equal(filtered.length, 1);
  assert.deepEqual(filtered[0].nodes.map((n) => n.model), ['传送带']);

  const allShown = filterModelTree(tree, { onlyWithProblems: false });
  assert.equal(allShown.length, 2);
});

await t('经典母题三步解剖：条件翻译高亮切词、过程切片时间轴、一题多解与变式错题关联', async () => {
  const master = await saveQuickMistakeCard({
    subject: 'physics',
    title: '传送带母题',
    stem: '物块滑上匀速传送带，若物块恰好不滑出顶端，求最短长度。',
    leadModel: '传送带',
    supportModels: ['临界条件'],
    rightChain: '先算共速时间再判摩擦突变',
    triggerSignals: ['匀速传送带', '恰好不滑出'],
    relaySteps: ['求共速前加速度与位移', '判共速瞬间静摩擦方向', '联立边界长度'],
    isClassicMaster: true,
  });
  const variant = await saveQuickMistakeCard({
    subject: 'physics',
    title: '传送带变式题 1',
    stem: '逆时针转动传送带上的滑块折返运动。',
    leadModel: '传送带',
    isClassicMaster: false,
  });

  const all = [master, variant];
  const hit = findClassicMasterForModel(all, '传送带', { subject: 'physics' });
  assert.equal(hit?.rec?.id, master.id);

  const anatomy = buildMasterAnatomyData(master);
  assert.ok(anatomy.translations.length >= 2);
  assert.equal(anatomy.slices.length, 3);
  assert.equal(anatomy.solutions.length, 0, '无真实已存一题多解时严禁捏造标签词假填充');

  const tokens = tokenizeStemWithTranslations(anatomy.stem, anatomy.translations);
  assert.ok(tokens.some((tk) => tk.kind === 'highlight' && tk.text === '匀速传送带'));
  assert.ok(tokens.some((tk) => tk.kind === 'highlight' && tk.text === '恰好不滑出'));

  const variants = findVariantMistakesForMaster(all, master);
  assert.deepEqual(variants.map((v) => v.rec.id), [variant.id]);

  // 晋升/取消母题补丁正常写回
  const demoted = applyMistakeCardPatch(master, { isClassicMaster: false });
  assert.equal(normalizeMistakeCard(demoted).isClassicMaster, false);
});

await t('吸顶返回上下文精准保存与恢复学科 / 模型 / 状态 / 滚动位置；普通卡片已移除空壳深度审题', () => {
  const store = makeStorage();
  saveBankReturnContext({ subject: 'math', selectedModel: '导数切线与公切线', status: 'active', onlyWithProblems: true, scrollY: 420 }, store);
  const loaded = loadBankReturnContext(store);
  assert.equal(loaded.subject, 'math');
  assert.equal(loaded.selectedModel, '导数切线与公切线');
  assert.equal(loaded.scrollY, 420);
  const href = buildBankReturnHref(loaded);
  assert.ok(href.includes('subject=math') && href.includes('restore=1'));

  const bankSrc = read('src/views/library/model-bank.js');
  const detailSrc = read('src/views/library/detail.js');
  const maSrc = read('src/views/library/master-anatomy.js');
  assert.equal(bankSrc.includes('深度审题 →'), false, '普通错题卡不得保留空壳「深度审题 →」');
  assert.ok(bankSrc.includes('四格解析 →'));
  assert.ok(bankSrc.includes('stats-kpi-grid') && bankSrc.includes('直达异法混排 →'));
  assert.ok(detailSrc.includes('sticky-return-bar') && detailSrc.includes('toggle-classic-master'));
  assert.ok(maSrc.includes('sticky-return-bar') && maSrc.includes('ma-timeline'));
});

console.log('\n[3] 语文精读室核心引擎重构与新旧入口收编');

await t('材料一 / 【甲】 / 出处行渲染为通栏眉标条绝不占第 1 层；单段超 140 字长古文智能切分为 3~4 意群层', () => {
  const longClassical = [
    '<!-- 第156页 -->',
    '材料一：',
    '六国破灭，非兵不利，战不善，弊在赂秦。赂秦而力亏，破灭之道也。或曰：六国互丧，率赂秦耶？曰：不赂者以赂者丧，盖失强援，不能独完。故曰：弊在赂秦也。然则诸侯之地有限，暴秦之欲无厌，奉之弥繁，侵之愈急。故不战而强弱胜负已判矣。至于颠覆，理固宜然。于是古人云：以地事秦，犹抱薪救火，薪不尽，火不灭。呜呼！以赂秦之地封天下之谋臣，以事秦之心礼天下之奇才，并力西向，则吾恐秦人食之不得下咽也。',
    '（节选自《六国论》）',
    '12. 下列对原文有关内容的概述，不正确的一项是（3分）',
    'A. 选项一',
  ].join('\n');

  const doc = parseClassicalStudyDocument(longClassical);
  assert.equal(doc.paragraphs[0].startsWith('六国破灭'), true, '材料一眉标绝不能占第 1 段');
  assert.equal(doc.exercises.length, 1);

  const blocks = buildLayeredClassicalBlocks(doc);
  const banners = blocks.filter((b) => b.kind === 'banner');
  const layers = blocks.filter((b) => b.kind === 'layer');
  assert.ok(banners.length >= 2, '材料一与出处行均应输出为通栏眉标条');
  assert.ok(layers.length >= 3 && layers.length <= 4, `单段长古文应智能切分为 3~4 层，实际为 ${layers.length}`);

  const anEmpty = deriveLayerStructureAnalysis(layers[0].text, 0, layers.length);
  assert.equal(anEmpty.hasData, false, '无 AI/手填结构数据时不得按段序伪造开篇定调等套话');
  const anSaved = deriveLayerStructureAnalysis(layers[0].text, 0, layers.length, null, { core: '破谬立论', method: '破立结合', role: '总起全篇' });
  assert.equal(anSaved.hasData, true);
  assert.equal(anSaved.core, '破谬立论');
});

await t('白区核心考点筛选：剔除官职/地名/人名与浅白词，且绝不拿本地 37 词硬表凑假考点', () => {
  assert.equal(isWhiteZoneTerm('太守'), true);
  assert.equal(isWhiteZoneTerm('咸阳'), true);
  assert.equal(isWhiteZoneTerm('齐王'), true);
  assert.equal(isWhiteZoneTerm('天下'), true);
  assert.equal(isWhiteZoneTerm('暴'), false);
  assert.equal(isWhiteZoneTerm('率'), false);

  const prose =
    '六国破灭，弊在赂秦。率赂秦耶？思厥先祖父，暴霜露，斩荆棘。奉之弥繁，侵之愈急，胜负之数已判矣。';
  // 仅传白区词时必须全部过滤并返回 0 条，绝不硬凑 5 条假词
  const onlyBad = filterClassicalWhiteZoneCorePoints(prose, [
    { id: 'bad-wz', term: '太守', meaning: '官职', sentence: '' },
  ]);
  assert.equal(onlyBad.length, 0);

  // 传入真实 AI/手动考点时保留非白区词并过滤白区词
  const mixed = filterClassicalWhiteZoneCorePoints(prose, [
    { id: 'bad-wz', term: '太守', meaning: '官职', sentence: '' },
    { id: 'good-1', term: '暴', meaning: '冒着', sentence: '暴霜露，斩荆棘。' },
    { id: 'good-2', term: '率', meaning: '全都', sentence: '率赂秦耶？' },
  ]);
  assert.deepEqual(mixed.map((p) => p.term), ['暴', '率']);
});

await t('现代文全文精读：完整保留自然段 + 彻底清除本地假初筛 + 旧 7 天字段静默忽略不生成复习任务', () => {
  const store = makeStorage();
  const essay = createModernEssay({
    title: '测试散文',
    source: '高三精读',
    rawText: '第一段描写北国清晨，却偏偏显得格外清冷而寂静。\n\n第二段写落叶仿佛一片片无声的信笺，脚踏上去声音也没有，气味也没有。',
  });
  assert.equal(essay.paragraphs.length, 2);

  const ann = {
    id: 'a1',
    quote: '却偏偏显得格外清冷而寂静',
    kind: 'anomaly',
    anomalyCode: 'R2',
    plainRewrite: '早上很安静很冷',
    comment: '用反差突出氛围',
    reviewIn7Days: true,
  };
  essay.annotations.push(ann);
  upsertModernEssay(essay, store);
  assert.equal(loadModernEssays(store).length, 1);

  // 旧调用方即便仍传 reviewIn7Days，也必须静默忽略，绝不再生成 7 天复习任务
  const pauseId = syncModernAnnotationToPauseNotes(essay, ann, store);
  assert.equal(pauseId, '', '现代文批注不得再关联任何 7 天复盘条目');
  assert.equal(loadPauseNotes(store).length, 0, '现代文反常识/妙句不得写入 7 天到期队列');
  assert.equal(loadModernEssays(store)[0].annotations[0].plainRewrite, '早上很安静很冷', '原有【平话还原】内容必须完整保留');
});

await t('新旧入口收编：主流程不再跳旧版 #/read/passage/，设置抽屉保留「旧词卡只读归档」', () => {
  for (const rel of ['src/views/read/index.js', 'src/views/read/shared.js', 'src/views/library/review.js', 'src/views/library/cards.js']) {
    const src = read(rel);
    assert.equal(src.includes('#/read/passage/'), false, `${rel} 不得再跳旧版红灯排雷详情页`);
  }
  const drawerSrc = read('src/components/settings-drawer.js');
  assert.ok(drawerSrc.includes('legacy-classical-archive') && drawerSrc.includes('旧词卡只读归档'));
});

console.log('\n[4] 今日训练台收口（4 独立标签 + 单点训练底部悬浮打印栏）');

await t('今日训练台顶部清晰分立 4 个独立标签，单点训练含底部悬浮打印栏与完整 @media print 隔离', () => {
  const trainSrc = read('src/views/train/index.js');
  const printCss = read('assets/css/print.css');
  assert.ok(trainSrc.includes("title: '当天快刷'"));
  assert.ok(trainSrc.includes("title: '4 轮记忆复习'"));
  assert.ok(trainSrc.includes("title: '裸题快辨 · 3 轮'"));
  assert.ok(trainSrc.includes("title: '动作特训'"));
  assert.equal(trainSrc.includes('A 类闪卡'), false, '训练台界面应移除 A 类闪卡等黑话');
  assert.ok(trainSrc.includes('action-sticky-print-bar'));
  assert.ok(trainSrc.includes('新窗口打开独立打印页'));
  assert.ok(printCss.includes('#mobile-bottom-nav') && printCss.includes('#print-root'));
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 10) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
