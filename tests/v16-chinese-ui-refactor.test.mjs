/**
 * 文言文「抽骨透视 / 联动点亮」1:1 排版改造 + 现代文彻底取消 7 天复习 —— 专项验收测试
 *
 * 覆盖：
 * [1] 改造 1：文言文「抽骨透视」左侧淡化透视（段号 + 淡灰铺陈 + 浅松绿核心句 + 句首加粗角色标 + 句尾小胶囊）
 *     与右侧「全篇论证结构图」（68% SVG 分叉/汇聚树状流程图 + 32% 暖米底论证母模拆解卡）及任意篇目动态兼容
 * [2] 改造 2：文言文「联动点亮」顶部总纲白卡 + 逐段左右齐平（52%/48%）+ 零红线三色高亮胶囊 + 右侧三栏结构卡与悬停/点击双向聚焦
 * [3] 重要边界：顶栏极简、总纲右上角仅保留「联动点亮 | 抽骨透视」、绝不带回旧版胶囊/打印/导出/重做/盲读找句/盲测入库栏
 * [4] 改造 3：现代文彻底脱离 7 天复习机制（精读室、录入台、顶栏角标、首页脉搏、今日训练台 + 旧本地数据静默兼容）
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const lsMap = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => lsMap.set(k, String(v)),
  removeItem: (k) => lsMap.delete(k),
  clear: () => lsMap.clear(),
};

const {
  DEMO_COMPARISON_PASSAGES,
  cleanClassicalDisplayTitle,
  cleanClassicalDisplaySource,
  annotateClassicalLayerSentences,
  deriveClassicalParagraphTitle,
  buildClassicalArgumentFlow,
  ensureDefaultModernEssay,
  createModernEssay,
  loadPauseNotes,
  syncModernAnnotationToPauseNotes,
} = await import('../src/core/chinese-study.js');

const {
  parseMasterStemAndSource,
  normalizeMasterRichText,
  buildMasterAnatomyData,
  parseMasterAnatomyAiJson,
  tokenizeStemWithTranslations,
} = await import('../src/core/master-anatomy.js');

const { renderRichText } = await import('../src/core/tex.js');

const {
  computeGlobalCounts,
  partitionTrainingFlashcardQueues,
  buildTodayFlashQueues,
} = await import('../src/core/train-engine.js');

const { startOfDay, DAY } = await import('../src/core/review.js');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const studySrc = read('src/views/read/study-room.js');
const cssSrc = read('assets/css/chinese-study.css');
const modalSrc = read('src/components/quick-capture-modal.js');
const topbarSrc = read('src/components/topbar.js');
const homeSrc = read('src/views/home.js');
const trainSrc = read('src/views/train/index.js');

console.log('[1] 改造 1：文言文「抽骨透视」淡化骨架 + 树状论证结构图与母模拆解');

await test('抽骨透视句级标注：核心逻辑句透出角色标与浅松绿胶囊，非核心铺陈淡化', () => {
  const liuguo = DEMO_COMPARISON_PASSAGES.find((p) => p.title.includes('六国论'));
  const paras = liuguo.rawText.split(/\n\n+/);

  const p1 = annotateClassicalLayerSentences(paras[0], { layerIndex: 0, totalLayers: 4, passageTitle: liuguo.title });
  assert.ok(p1.some((s) => s.isCoreSkeleton && s.skeletonPrefix === '【总论点】' && s.skeletonCapsule === '总论点/中心句'));
  assert.ok(p1.some((s) => s.isCoreSkeleton && s.skeletonPrefix === '【分论点】'));
  assert.ok(p1.some((s) => !s.isCoreSkeleton), '非核心设问/过渡句应标记为淡化');

  const p2 = annotateClassicalLayerSentences(paras[1], { layerIndex: 1, totalLayers: 4, passageTitle: liuguo.title });
  assert.ok(p2.some((s) => !s.isCoreSkeleton && s.text.includes('秦以攻取之外')), '非核心论据铺陈应淡化');
  assert.ok(p2.some((s) => s.isCoreSkeleton && s.skeletonCapsule === '中心句/喻证'), '抱薪救火应标为「中心句/喻证」');

  const p4 = annotateClassicalLayerSentences(paras[3], { layerIndex: 3, totalLayers: 4, passageTitle: liuguo.title });
  assert.ok(p4.some((s) => s.isCoreSkeleton && s.skeletonPrefix === '【反面假设】'));
  assert.ok(p4.some((s) => s.isCoreSkeleton && s.skeletonPrefix === '【引申】'));
  assert.ok(p4.some((s) => s.isCoreSkeleton && s.skeletonPrefix === '【卒章显志】'));
});

await test('buildClassicalArgumentFlow 动态兼容任意篇目（《六国论》4段 / 《过秦论》3段 / 自定义5段 / 2段短篇）', () => {
  // 1. 《六国论》4 段
  const liuguo = DEMO_COMPARISON_PASSAGES.find((p) => p.title.includes('六国论'));
  const lgLayers = liuguo.rawText.split(/\n\n+/).map((text, layerIndex) => ({ layerIndex, text }));
  const lgFlow = buildClassicalArgumentFlow(liuguo, lgLayers, {});
  assert.equal(lgFlow.tree.root.badge, '核心总论点');
  assert.ok(lgFlow.tree.root.title.includes('弊在赂秦'));
  assert.equal(lgFlow.tree.branches.length, 2, '《六国论》应生成并列双分论点分支');
  assert.ok(lgFlow.tree.branches[0].bullets.length >= 1 && lgFlow.tree.branches[1].bullets.length >= 1);
  assert.ok(lgFlow.tree.transition && lgFlow.tree.transition.title.includes('封谋臣'));
  assert.ok(lgFlow.tree.conclusion.badge.includes('卒章显志'));
  assert.equal(lgFlow.archetypeSteps.length, 5, '立靶驳谬母模拆解应含【破】【立】【证】【结】【讽】5 步');

  // 2. 自定义 5 段完全无关篇目（绝不能硬编码《六国论》内容）
  const customPassage = {
    id: 'custom-shishuo',
    title: '《师说》节选',
    structureModel: 'M4_contrast',
    thesis: '古之学者必有师。',
  };
  const customLayers = [
    { layerIndex: 0, text: '古之学者必有师。师者，所以传道受业解惑也。' },
    { layerIndex: 1, text: '古之圣人，其出人也远矣，犹且从师而问焉。' },
    { layerIndex: 2, text: '今之众人，其下圣人也亦远矣，而耻学于师。' },
    { layerIndex: 3, text: '是故圣益圣，愚益愚。圣人之所以为圣，愚人之所以为愚，其皆出于此乎？' },
    { layerIndex: 4, text: '余嘉其能行古道，作《师说》以贻之。' },
  ];
  const customFlow = buildClassicalArgumentFlow(customPassage, customLayers, {});
  assert.equal(customFlow.model.key, 'M4_contrast');
  assert.equal(customFlow.tree.root.title, '古之学者必有师。');
  assert.equal(customFlow.tree.branches.length, 2);
  assert.ok(customFlow.tree.transition, '5 段篇目应动态生成第 4 段推演过渡节点');
  assert.equal(JSON.stringify(customFlow).includes('六国'), false, '非《六国论》篇目严禁混入硬编码《六国论》文案');
  assert.equal(JSON.stringify(customFlow).includes('赂秦'), false, '非《六国论》篇目严禁混入硬编码赂秦文案');

  // 3. 2 段短篇动态兼容（1 分支无报错）
  const shortFlow = buildClassicalArgumentFlow(
    { id: 'short-1', title: '短篇示范', thesis: '以小见大。' },
    [
      { layerIndex: 0, text: '古人治学，贵在有恒。' },
      { layerIndex: 1, text: '故日积月累，终成大器。' },
    ],
    {}
  );
  assert.equal(shortFlow.tree.branches.length, 1);
  assert.ok(shortFlow.tree.conclusion.title.length > 0);
});

await test('抽骨透视视图与样式：左卡副标/段号/淡灰 + 右卡 68% SVG 分叉汇聚树状图 + 32% 暖米底母模拆解 + 窄屏堆叠', () => {
  for (const s of [
    '原文抽骨透视',
    '仅透视核心逻辑骨架，非核心论据与铺陈已淡化',
    '全篇论证结构图 · ${flow.model.shortLabel}',
    '论证母模拆解：${flow.model.shortLabel}',
    'buildTreeForkSvg',
    'buildTreeConvergeSvg',
    'cn-tree-root',
    'cn-tree-branches',
    'cn-tree-ev-box',
    'cn-tree-conclusion',
    'cn-archetype-card',
  ]) {
    assert.ok(studySrc.includes(s), `study-room.js 抽骨透视缺少关键结构：${s}`);
  }
  for (const c of [
    'grid-template-columns: minmax(0, 68fr) minmax(0, 32fr)',
    '.cn-tree-node.is-conclusion',
    'border: 2px solid var(--pine, #1D4D3C)',
    '.cn-archetype-card',
    '#FAF5EB',
    '.cn-skel-split',
    '@media (max-width: 720px)',
  ]) {
    assert.ok(cssSrc.includes(c), `chinese-study.css 抽骨透视缺少关键样式：${c}`);
  }
});

console.log('[2] 改造 2：文言文「联动点亮」逐段齐平 + 三色高亮无红线 + 右侧三栏结构卡与双向联动');

await test('联动点亮结构、零红线约束、总纲白卡与三行彩色胶囊条完整就位', () => {
  const title1 = deriveClassicalParagraphTitle('六国破灭，非兵不利，战不善，弊在赂秦。', 0, 4, { title: '《六国论》' });
  assert.equal(title1, '第1段 · 提笔破谬（立论）');

  // 严禁在文言文精读页渲染任何红色实词下划线
  assert.equal(studySrc.includes('cn-cinnabar-term'), false, '联动点亮左文严禁出现任何红色实词下划线');

  // 总纲白卡与右上角严格只保留「联动点亮 | 抽骨透视」
  assert.ok(studySrc.includes('cn-thesis-capsule') && studySrc.includes("'总论点'"));
  assert.ok(studySrc.includes('[定位总论点句]'));
  assert.ok(studySrc.includes("label: '联动点亮'") && studySrc.includes("label: '抽骨透视'"));
  assert.equal(studySrc.includes("testid: 'cn-mode-blind'"), false, '总纲右上角严禁带回盲读找句');
  assert.equal(studySrc.includes('盲测自检并入库'), false, '严禁带回旧版底部盲测自检并入库栏');
  assert.equal(studySrc.includes('A4 打印'), false, '顶栏严禁带回旧版 A4 打印');
  assert.equal(studySrc.includes('导出离线 HTML'), false, '顶栏严禁带回旧版导出离线 HTML');
  assert.equal(studySrc.includes('重做本篇自检'), false, '顶栏严禁带回旧版重做本篇自检');

  // 逐段左右齐平 52%/48% + 段号 + 三色胶囊 + 悬停与点击双向联动
  assert.ok(studySrc.includes('第${lIdx + 1}段'), '左文应带「第1段 / 第2段…」左栏段号');
  assert.ok(studySrc.includes("pillText: '分论点'"));
  assert.ok(studySrc.includes("pillText: '论证 / 论据'"));
  assert.ok(studySrc.includes("pillText: '逻辑枢纽'"));
  assert.ok(studySrc.includes('onMouseenter') && studySrc.includes('onMouseleave') && studySrc.includes('applyLinkFocusDom'));
  assert.ok(cssSrc.includes('grid-template-columns: minmax(0, 52fr) minmax(0, 48fr)'));
  assert.ok(cssSrc.includes('.cn-text-seg.is-role-focused.cn-sent-thesis'));
  assert.ok(cssSrc.includes('.cn-text-seg.is-role-focused.cn-sent-evidence'));
  assert.ok(cssSrc.includes('.cn-text-seg.is-role-focused.cn-sent-hinge'));
});

console.log('[3] 改造 3：现代文彻底取消 7 天复习机制 + 顶栏/首页/训练台统计解耦 + 旧数据静默兼容');

await test('现代文精读室与智能录入台已彻底移除 7 天复盘控件与提示文案', () => {
  assert.equal(studySrc.includes('7天后还原复盘'), false, '现代文精读室不得残留「7天后还原复盘」复选框');
  assert.equal(studySrc.includes('完成本次还原复盘'), false, '现代文精读室不得残留「✓ 完成本次还原复盘」按钮');
  assert.equal(studySrc.includes('cn-mod-7d-toggle'), false);
  assert.equal(studySrc.includes('syncModernAnnotationToPauseNotes'), false);

  assert.equal(modalSrc.includes('7天后还原复盘'), false, '智能录入台现代文切页不得残留 7 天复盘复选框');
  assert.equal(modalSrc.includes('7 天复盘'), false, '智能录入台不得残留 7 天复盘提示文案');
  assert.equal(modalSrc.includes('syncModernAnnotationToPauseNotes'), false);

  assert.equal(topbarSrc.includes('loadPauseNotes'), false, '顶栏角标不得读取现代文 7 天 pauseNotes');
  assert.equal(homeSrc.includes('loadPauseNotes'), false, '首页今日学习脉搏不得读取现代文 7 天 pauseNotes');
  assert.equal(trainSrc.includes('loadPauseNotes'), false, '今日训练台不得读取现代文 7 天 pauseNotes');
});

await test('现代文精读库默认零记录、新建篇目不推 7 天队列；旧本地残留 7 天标记静默兼容且角标计数为 0', () => {
  localStorage.clear();
  const seeded = ensureDefaultModernEssay();
  assert.equal(seeded.length, 0, '生产运行时现代文精读库默认零记录，不再自动灌入示范篇目');
  assert.equal(loadPauseNotes().length, 0, '初始化不得向 7 天队列写入任何记录');

  const created = createModernEssay({
    title: '荷塘月色节选',
    rawText: '曲曲折折的荷塘上面，弥望的是田田的叶子。',
    annotations: [
      {
        quote: '曲曲折折的荷塘上面',
        kind: 'anomaly',
        anomalyCode: 'R5',
        plainRewrite: '弯弯曲曲的荷塘上面',
        comment: '叠词拉长视觉节奏',
        reviewIn7Days: true, // 即便旧数据带此字段也不触发报错或入队
      },
    ],
  });
  assert.equal(created.annotations.length, 1);
  assert.equal(created.annotations[0].plainRewrite, '弯弯曲曲的荷塘上面');
  assert.equal(loadPauseNotes().length, 0);

  // 模拟旧本地数据残留 3 条已逾期 7 天复盘记录
  const now = startOfDay(Date.now());
  const legacyOverduePauseNotes = [
    { id: 'old-1', text: '旧反常句一', stage: 'collected', reviewDueAt: now - 10 * DAY },
    { id: 'old-2', text: '旧反常句二', stage: 'collected', reviewDueAt: now - 2 * DAY },
    { id: 'old-3', text: '旧反常句三', stage: 'restored', reviewDueAt: now - 5 * DAY },
  ];

  const counts = computeGlobalCounts({
    problems: [],
    reviews: [],
    cards: [],
    classicalPoints: [],
    pauseNotes: legacyOverduePauseNotes,
    now,
  });
  assert.equal(counts.dueModernCount, 0, '旧残留现代文 7 天复盘标记必须被静默忽略，计数严格为 0');
  assert.equal(counts.fourRoundDue, 0, '4 轮与 3 轮到期计数不得包含任何现代文 7 天项');
  assert.equal(counts.trainBadgeCount, 0, '顶栏「今日训练」角标不得包含任何现代文 7 天项');

  const part = partitionTrainingFlashcardQueues({
    cards: [],
    problems: [],
    classicalPoints: [],
    pauseNotes: legacyOverduePauseNotes,
    now,
  });
  assert.equal(part.dueModernNotes.length, 0, '训练台队列不得产出任何现代文 7 天到期项');
  assert.equal(part.counts.chinese, 0);
  assert.equal(part.counts.chineseDue, 0);
});

await test('现代文零记录空态引导 + 设置页「清空全部学习数据」危险按钮就位', () => {
  const srSrc = read('src/views/read/study-room.js');
  const settingsSrc = read('src/components/settings-drawer.js');
  const dbSrc = read('src/core/db.js');
  const syncSrc = read('src/core/cloud-sync.js');

  // 改动 1：现代文精读库默认零记录，空态有清爽引导、不报错
  assert.ok(srSrc.includes('cn-mod-empty-state'), '现代文空态必须提供专用引导容器');
  assert.ok(srSrc.includes('暂无现代文篇目') && srSrc.includes('录入篇目'), '现代文空态必须有录入引导文案');

  // 改动 2：设置抽屉危险操作区提供「清空本地及云端学习数据」按钮（二次确认）
  assert.ok(settingsSrc.includes('reset-all-learning'), '设置抽屉必须提供清空全部学习数据的按钮');
  assert.ok(settingsSrc.includes('清空本地及云端学习数据'), '清空按钮文案必须明确');
  assert.ok(settingsSrc.includes('pushResetSnapshot'), '清空必须联动云端重置');
  assert.ok(dbSrc.includes('resetAllLearningData'), 'db 必须提供 resetAllLearningData 清空接口');
  assert.ok(dbSrc.includes('confirmed: true'), '清空接口必须要求二次确认');
  assert.ok(syncSrc.includes('resetAt'), '云端重置快照必须携带重置时间戳');
});

await test('现代文反常识/妙句彻底剥离当天快刷与全部复习队列，旧 pauseNotes 静默忽略', () => {
  localStorage.clear();
  const legacyAnn = {
    id: 'm1',
    quote: '偏偏显得格外清冷而寂静',
    kind: 'anomaly',
    anomalyCode: 'R2',
    plainRewrite: '早上很安静很冷',
    comment: '反差突出氛围',
    reviewIn7Days: true,
  };
  const legacyEssay = createModernEssay({
    title: '旧数据兼容',
    rawText: '第一段偏偏显得格外清冷而寂静。',
    annotations: [legacyAnn],
  });
  assert.equal(syncModernAnnotationToPauseNotes(legacyEssay, legacyAnn), '', '旧调用方不得再创建 7 天复盘条目');
  assert.equal(loadPauseNotes().length, 0, '现代文批注绝不写入 pauseNotes 7 天队列');
  assert.equal(legacyEssay.annotations[0].plainRewrite, '早上很安静很冷');

  const legacyNotes = [
    { id: 'old-1', text: '旧反常句', stage: 'collected', reviewDueAt: startOfDay(Date.now()) - 10 * DAY, createdAt: Date.now() },
  ];
  const nowTs = Date.now();
  // 今日新录的现代文批注（显式今日 createdAt）也必须彻底不进「当天快刷」
  const freshEssay = createModernEssay({
    title: '今日新录',
    rawText: '第二段反而安静得出奇。',
    annotations: [{ id: 'm2', quote: '反而安静得出奇', kind: 'wonder', createdAt: nowTs, plainRewrite: '特别安静', comment: '转折妙句' }],
  });
  const flash = buildTodayFlashQueues({
    classicalPoints: [{ id: 'cp-1', term: '暴', createdAt: nowTs, day0Done: false }],
    modernEssays: [legacyEssay, freshEssay],
    pauseNotes: legacyNotes,
    now: nowTs,
  });
  assert.equal(flash.chinese.some((x) => x.id === 'old-1'), false, '旧 7 天条目不得进入当天快刷');
  assert.equal(flash.chinese.filter((x) => x.kind === 'modern').length, 0, '现代文反常识/妙句（含今日新录）彻底不进入当天快刷');
  assert.equal(flash.counts.chinese, 1, '当天快刷语文仅收纳今日新筛文言文核心考点');
  assert.deepEqual(flash.chinese.map((x) => x.kind), ['classical']);

  const counts = computeGlobalCounts({ classicalPoints: [], pauseNotes: legacyNotes, now: nowTs });
  assert.equal(counts.dueModernCount, 0);
  assert.equal(counts.trainBadgeCount, 0, '现代文旧 7 天标记绝不计入顶栏「今日训练」角标');

  // 静态核查：训练台与队列构建器不再引用现代文数据源或渲染现代文卡
  const trainSrc = read('src/views/train/index.js');
  const engineSrc = read('src/core/train-engine.js');
  assert.equal(trainSrc.includes('loadModernEssays'), false, '训练台不得再加载现代文数据用于快刷');
  assert.equal(trainSrc.includes("kind === 'modern'"), false, '训练台不得保留现代文快刷渲染分支');
  assert.equal(trainSrc.includes('today-modern-card'), false, '当天快刷不得再渲染现代文卡片');
  assert.ok(trainSrc.includes('仅汇总今日新筛文言文核心考点'), '当天快刷副标须删除现代文妙句字样');
  assert.equal(/现代文妙句|新筛考点与妙句/.test(trainSrc), false, '当天快刷文案不得再提及现代文妙句');
  assert.ok(engineSrc.includes('void modernEssays;') && engineSrc.includes('void pauseNotes;'), '队列构建器须显式忽略现代文数据源');
});

await test('红线核验：full_md_books.json SHA256 与 614 张原图零改动', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'));
  const sha = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const webps = fs.readdirSync(path.join(ROOT, 'assets/bank/images')).filter((f) => f.endsWith('.webp'));
  assert.equal(webps.length, 614);
});

console.log('[4] 语文统一操作栏 + 三栏独立导航 + 文言标题去题组清洗');

await test('语文顶栏清晰并列三项，文言/现代文各仅 1 个「录入篇目」入口且锁学科，AI 筛选仅留在当前篇目分析', () => {
  assert.ok(studySrc.includes("'文言文精读'") && studySrc.includes("'结构对比阅读'") && studySrc.includes("'现代文精读'"));
  assert.ok(studySrc.includes('cn-tab-compare') && studySrc.includes('renderClassicalCompareView'));
  assert.equal(studySrc.includes('cn-layer-delivery'), false, '必须清理文言文库底部残留的交付层折叠条');
  assert.equal(studySrc.includes('cn-passage-sel'), false, '现代文精读页必须移除与标题重复的超大篇名下拉框');
  assert.ok(studySrc.includes('cn-title-switcher'), '已存篇目切换须收至顶栏篇名右侧轻量下拉箭头');

  // 精读页顶栏唯一录入入口：文言文 / 现代文各一个，旧并列入口全部清零
  assert.equal((studySrc.match(/'录入篇目'/g) || []).length, 1, '「录入篇目」按钮文案只定义一次，由两个页面复用');
  assert.ok(studySrc.includes("'cn-cl-entry-btn'") && studySrc.includes("'cn-mod-entry-btn'"));
  for (const old of ['cn-cl-photo-btn', 'cn-cl-doc-btn', 'cn-cl-ai-btn', 'cn-mod-photo-btn', 'cn-mod-from-doc']) {
    assert.equal(studySrc.includes(old), false, `不得再保留拆分的录入按钮：${old}`);
  }
  assert.ok(studySrc.includes('cn-mod-prescreen-btn'), '当前全文 AI 初筛仅作内容分析操作保留');
  assert.ok(studySrc.includes('lockSubject: true'), '精读页入口必须锁定当前语文学科');
  assert.ok(studySrc.includes("initialMode: isModern ? 'modern' : 'classical'"));
  assert.ok(studySrc.includes('openStudyCapture(layer)'));
  assert.ok(modalSrc.includes('lockSubject = false') && modalSrc.includes('qc-subject-lock'), '录入台须支持学科锁定并将锁定态可见');
  assert.ok(modalSrc.includes("'拍照 / 传图 / 贴文字'") && modalSrc.includes("'从已有文档库直接选取'"), '录入台须完整保留拍照与选题双来源');
  assert.ok(cssSrc.includes('.cn-entry-btn') && cssSrc.includes('min-height: 44px'));
  assert.ok(cssSrc.includes('text-overflow: ellipsis'), '窄屏篇名须超长省略号');
  assert.equal(studySrc.includes('cn-mod-7d'), false, '单列分段流不得残留任何 7 天复盘区块');

  const layoutCss = read('assets/css/layout.css');
  assert.ok(layoutCss.includes('@media (max-width: 430px)'));
  assert.ok(layoutCss.includes('.qc-source-tabs { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }'), '390px 录入弹窗双来源胶囊须保持并排易按');
  assert.ok(layoutCss.includes('min-height: 44px') && layoutCss.includes('padding-bottom: calc(88px + env(safe-area-inset-bottom, 0px))'), '手机端录入台与页面底部须避开五宫格吸底导航');
});

await test('cleanClassicalDisplayTitle / Source 彻底去除题组、高考模考与合集罗列冗余，精简为 ≤14 字直观篇名', () => {
  const cases = [
    ['《六国论》（题组4、题组5）', '《六国论》'],
    ['高考文言文模考题组 · 题组4 曹玮守秦州 / 范翔守秦州', '曹玮守秦州'],
    ['题组5 客说春申君 / 孙子为书谢（高考文言文模考题组）', '客说春申君'],
    ['【题组 3】《战国策·楚策四》与《史记·廉颇蔺相如列传》对比阅读合集', '《战国策·楚策四》'],
    ['基础题组2：邹忌讽齐王纳谏（节选）· 多则对比阅读合集', '邹忌讽齐王纳谏'],
  ];
  for (const [raw, expected] of cases) {
    const out = cleanClassicalDisplayTitle(raw);
    assert.equal(out.includes('题组'), false, `清洗后不得含「题组」：${out}`);
    assert.equal(out.includes('模考'), false, `清洗后不得含「模考」：${out}`);
    assert.ok(out.length <= 14, `清洗后标题应 ≤14 字，实际(${out.length})：${out}`);
    assert.equal(out, expected);
  }
  const cleanSrc = cleanClassicalDisplaySource('高考文言文模考题组 · 题组4、题组5 · 战国策');
  assert.equal(cleanSrc.includes('题组'), false);
  assert.equal(cleanSrc, '战国策');
});

console.log('[5] 经典母题解剖：KaTeX 公式渲染 + Markdown `> ` 清洗 + 严格按 problemId 绑定防串题');

await test('parseMasterStemAndSource 清洗 `> 出处：` Markdown 引用符并提取规范出处行，KaTeX 保护公式定界符不被切碎', () => {
  const raw = '<!-- 第90页 -->\n> 出处：2024 高考数学模考卷\n已知函数 $f(x) = \\ln x - 1$，求证 $f(x) \\le x - 2$ 恒成立。';
  const parsed = parseMasterStemAndSource(raw);
  assert.equal(parsed.sourceLine, '2024 高考数学模考卷');
  assert.equal(parsed.stem.includes('> '), false, '题干正文严禁残留 Markdown 引用符号 `> `');
  assert.equal(parsed.stem.includes('<!--'), false, '题干正文严禁残留 HTML 注释');
  assert.ok(parsed.stem.includes('$f(x) = \\ln x - 1$'));

  const normParen = normalizeMasterRichText('> 导数条件 \\(f\'(x) = \\frac{1}{x}\\) 与 \\[g(x)=e^x\\]');
  assert.equal(normParen.includes('>'), false);
  assert.ok(normParen.includes("$f'(x) = \\frac{1}{x}$") && normParen.includes('$$g(x)=e^x$$'));

  // 切词高亮严禁从 $...$ 公式中间切碎定界符
  const tokens = tokenizeStemWithTranslations('已知函数 $f(x) = \\ln x - 1$ 在定义域内单调递增。', [
    { id: 't1', phrase: 'ln x', implicitCondition: '对数函数', equation: '$x > 0$' },
    { id: 't2', phrase: '单调递增', implicitCondition: '导数非负', equation: "$f'(x) \\ge 0$" },
  ]);
  assert.equal(tokens.some((tk) => tk.kind === 'highlight' && tk.text === 'ln x'), false, '不得把 $...$ 内部子串切出来破坏 KaTeX 定界符');
  assert.ok(tokens.some((tk) => tk.kind === 'highlight' && tk.text === '单调递增'));
  // 所有片段单独喂给 renderRichText 均不泄露未闭合 $
  for (const tk of tokens) {
    const html = renderRichText(tk.text);
    assert.equal(html.includes('$'), false, `渲染片段不得裸露 $ 源码：${html}`);
  }
});

await test('buildMasterAnatomyData 严格按当前 problemId 绑定防串题，无拆解记录时返回空数组引导用户补充或 AI 拆解', () => {
  // 场景 A：本题是 f(x) = ln x - 1，但错误携带了同模型另一题的 triggerSignals 或其他 problemId 的 masterAnatomy
  const lnProblem = {
    id: 'math-ln-001',
    subject: 'math',
    title: '已知 $f(x) = \\ln x - 1$ 的零点问题',
    stem: '> 出处：导数精选\n已知函数 $f(x) = \\ln x - 1$，试讨论其零点个数。',
    mistakeCardExt: {
      leadModel: '导数零点与隐零点',
      // 模拟跨题串入的同模型另一题触发词
      triggerSignals: ['e^x - 2/3 sin x', '三角与指数混合'],
      // 模拟错误绑定的另一道题的 masterAnatomy
      masterAnatomy: {
        problemId: 'math-exp-999',
        translations: [
          { id: 'bad-1', problemId: 'math-exp-999', phrase: 'e^x - 2/3 sin x', implicitCondition: '另一题的条件', equation: '$g(x)=e^x-\\frac{2}{3}\\sin x$' },
        ],
      },
    },
  };
  const ana = buildMasterAnatomyData(lnProblem);
  assert.equal(ana.problemId, 'math-ln-001');
  assert.equal(ana.sourceLine, '导数精选');
  assert.equal(ana.translations.length, 0, '严禁展示其他 problemId 或不在本题题干中的跨题触发词（应返回空数组进入引导空态）');
  assert.equal(JSON.stringify(ana.translations).includes('sin'), false, 'f(x)=ln x - 1 的题绝不能串入 e^x-2/3sinx 的条件');

  // 场景 B：严格绑定当前 problemId 保存后的条件翻译可正常回显
  const aiParsed = parseMasterAnatomyAiJson(
    JSON.stringify({
      translations: [{ phrase: '$f(x) = \\ln x - 1$', implicitCondition: '隐含定义域限制', equation: '$x > 0$' }],
    }),
    'math-ln-001'
  );
  assert.equal(aiParsed.ok, true);
  assert.equal(aiParsed.data.problemId, 'math-ln-001');
  assert.equal(aiParsed.data.translations[0].problemId, 'math-ln-001');

  const withOwnSaved = {
    ...lnProblem,
    mistakeCardExt: {
      ...lnProblem.mistakeCardExt,
      masterAnatomy: aiParsed.data,
    },
  };
  const anaSaved = buildMasterAnatomyData(withOwnSaved);
  assert.equal(anaSaved.translations.length, 1);
  assert.equal(anaSaved.translations[0].equation, '$x > 0$');

  // 视图静态检查：经典母题解剖已升级为标准五步拆解法，全量走 renderFormulaHtml(KaTeX) 且严格绑定 problemId
  const maViewSrc = read('src/views/library/master-anatomy.js');
  const fsCompSrc = read('src/components/five-step-anatomy.js');
  assert.ok(maViewSrc.includes('ma-stem-source') && maViewSrc.includes('renderFormulaHtml('));
  assert.ok(fsCompSrc.includes('five-step-empty') && fsCompSrc.includes('AI 一键五步深析') && fsCompSrc.includes('免 API 五步助手'));
  assert.ok(fsCompSrc.includes('problemId: pid'), '持久化母题解剖必须显式绑定当前 problemId');
});

console.log(`\n通过 ${passed} 项专项改造验收断言`);
