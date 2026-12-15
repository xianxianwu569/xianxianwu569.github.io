/**
 * V2.0 Batch 1（底层排毒与词典统一 + Day 0/1 调度边界修复）专项验收测试
 *
 * 覆盖：
 * [1] 全仓伪智能零产出（文言文 / 现代文 / 物理 / 数学 / 通用原理示意角标）
 * [2] V2.0 唯一权威封闭词典（物理 25+1 角色分组 + 4 卡点 / 数学五格+10 运算故障+禁词 / 语文 9 反常+9 母题+阅读十错因 A~J+文言三大体裁）
 * [3] Day 0 / Day 1 调度边界 + 启动期旧数据自动纠偏 + 自测本与 4 轮单卡墓碑删除防回弹
 * [4] 红线守卫（full_md_books.json SHA256 与 614 原图零改动）
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const lsMap = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => lsMap.set(k, String(v)),
  removeItem: (k) => lsMap.delete(k),
  clear: () => lsMap.clear(),
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { db } = await import('../src/core/db.js');
await db.init();

const {
  DICTIONARY_VERSION,
  PHYSICS,
  PHYSICS_MODELS,
  PHYSICS_FAULTS,
  NO_MODEL_SUBFAMILIES,
  MATH,
  MATH_FIVE_GRIDS,
  MATH_CALC_FAULTS,
  CHINESE,
  CLASSICAL_GENRES,
  BANNED_FAULT_WORDS,
  containsBannedFaultWord,
  getPathologiesForSubject,
  normalizeClassicalGenre,
  resolveClosedPhysicsModel,
} = await import('../src/core/taxonomy-dictionary.js');

const { validateMistakeFaultText } = await import('../src/engines/shared/mistake-remedy.js');
const { resolveMathBook } = await import('../src/engines/math/index.js');
const { inferPhysicsModelKey, PHYS_MODEL_CATALOG } = await import('../src/core/past-papers.js');
const { normalizeProblem } = await import('../src/core/schema.js');
const { buildTriggerSignalsTable } = await import('../src/core/mistake-card.js');
const { resolveInteractiveVisualForProblem } = await import('../src/core/deep-workbench.js');

const chineseStudy = await import('../src/core/chinese-study.js');
const {
  extractAutoCorePointsForPassage,
  filterClassicalWhiteZoneCorePoints,
  deriveLayerStructureAnalysis,
  annotateClassicalLayerSentences,
  deriveClassicalParagraphTitle,
  deriveSkeletonNodes,
  buildClassicalArgumentFlow,
  buildClassicalBoneProfile,
  inferClassicalStructureModel,
} = chineseStudy;

const {
  inspectTrainingItemMeta,
  buildActionSubtabCards,
  buildTodayFlashQueues,
  buildFourRoundMemoryQueues,
  buildRetrievalRoundQueues,
} = await import('../src/core/train-engine.js');

const { saveQuickConceptCard, saveQuickMistakeCard, saveQuickActionMistake } = await import('../src/core/quick-capture.js');
const { saveClassicalPassage, addPointToPassage, deleteClassicalPoint } = await import('../src/core/classical.js');
const { remediateDay0Schedule } = await import('../src/core/review-backfill.js');
const { startOfDay, DAY } = await import('../src/core/review.js');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log('\n[1] 全仓伪智能零产出验收');

await test('文言文：全套本地造假函数彻底清零（零假实词 / 零段序套话 / 零正则涂色 / 零假树图 / 零默认 M2）', () => {
  const prose = '于是太守与宾客来饮于此，饮少辄醉，而年又最高，故自号曰醉翁也。然则何时而乐耶？';
  assert.deepEqual(extractAutoCorePointsForPassage({ id: 'p0', rawText: prose }), []);
  assert.deepEqual(filterClassicalWhiteZoneCorePoints(prose, [{ term: '太守', meaning: '官职' }]), []);
  assert.equal(deriveLayerStructureAnalysis(prose, 0, 3).hasData, false);
  assert.equal(deriveLayerStructureAnalysis(prose, 2, 3).role, '');
  assert.ok(annotateClassicalLayerSentences(prose).every((s) => s.role === 'normal' && !s.isCoreSkeleton));
  assert.equal(deriveClassicalParagraphTitle(prose, 0, 3, {}), '第1段');
  assert.equal(deriveClassicalParagraphTitle(prose, 2, 3, {}), '第3段');
  assert.deepEqual(deriveSkeletonNodes({ id: 'p0', rawText: prose }, [{ id: 'pt1', term: '辄', sentence: prose }]), []);
  const flow = buildClassicalArgumentFlow({ id: 'p0', rawText: prose }, [{ text: prose }, { text: '第二段。' }], {});
  assert.equal(flow.hasStructure, false);
  assert.equal(flow.tree, null);
  const bone = buildClassicalBoneProfile({ id: 'p0', rawText: prose });
  assert.equal(bone.hasData, false);
  assert.deepEqual(bone.opening, []);
  assert.deepEqual(bone.ending, []);
  assert.equal(inferClassicalStructureModel({ title: '任意未定类篇目', rawText: prose }), null);
});

await test('现代文：彻底删除 suggestModernHighlightsLocal 与本地快速初筛按钮，无 API 时引导打开免 API 助手', () => {
  assert.equal('suggestModernHighlightsLocal' in chineseStudy, false, 'suggestModernHighlightsLocal 必须彻底删除');
  const srSrc = read('src/views/read/study-room.js');
  const modalSrc = read('src/components/quick-capture-modal.js');
  assert.equal(srSrc.includes('suggestModernHighlightsLocal'), false);
  assert.equal(modalSrc.includes('suggestModernHighlightsLocal'), false);
  assert.equal(modalSrc.includes('本地快速初筛反常 / 妙句'), false);
  assert.ok(srSrc.includes('openModernNoApiAssistant'), '现代文 AI 筛选无 Key/失败时须打开免 API 助手');
  assert.ok(modalSrc.includes('engineBar.openNoApi?.()'), '录入台 AI 失败时须展开免 API 助手而非静默降级');
});

await test('物理与数学：零假第一刀 / 零内置示例卡 / 零假工具箱 / 零关键词猜模型 / 零占位白板 / 通用动图明确角标', () => {
  // 1. train-engine.js：无真实数据时零假第一刀、零内置示例卡
  const meta = inspectTrainingItemMeta({
    id: 'res-bare',
    isReserve: true,
    subject: 'physics',
    stem: '光滑斜面滑块下滑。',
    fingerprint: { subject: 'physics', leadModel: '斜面滑块', tools: ['动能定理'] },
  });
  assert.equal(meta.rightChain, '', 'inspectTrainingItemMeta 不得拼接假第一刀');
  assert.deepEqual(buildActionSubtabCards({ problems: [], reservePool: [], subject: 'physics', subTab: 'translate' }), []);
  assert.deepEqual(buildActionSubtabCards({ problems: [], reservePool: [], subject: 'physics', subTab: 'first_step' }), []);
  assert.deepEqual(buildActionSubtabCards({ problems: [], reservePool: [], subject: 'physics', subTab: 'pitfall_sniper' }), []);

  // 2. mistake-card.js：缺 rightChain 时不伪造「调用【XX】标准模型切入」
  const sigTable = buildTriggerSignalsTable([
    { id: 'p-sig', subject: 'physics', mistakeCardExt: { leadModel: '传送带', triggerSignals: ['共速'], rightChain: '' } },
  ]);
  assert.equal(sigTable.length, 1);
  assert.equal(sigTable[0].firstMove, '');
  assert.equal(sigTable[0].firstMove.includes('标准模型切入'), false);

  // 3. engines/math/index.js：缺 toolbox 时返回空数组，不伪造「代价：中 / 超过5行止损」
  const mb = resolveMathBook({ meta: { id: 'm1', type: 'calculation', subject: 'math', modules: ['导数'] }, calculation: {} });
  assert.deepEqual(mb.toolbox, []);

  // 4. engines/calc/modeling.js：不拿结论充白送条件、不拿标题充事件点
  const calcModelingSrc = read('src/engines/calc/modeling.js');
  assert.equal(calcModelingSrc.includes('modules.map((m) => m.conclusion)'), false);
  assert.equal(calcModelingSrc.includes('`第 ${i + 1} 段 · ${m.title}`'), false);

  // 5. past-papers.js：废除旧 12 类关键词乱猜，走 25+1 封闭词典，无归类时标「待归类」
  assert.equal(PHYS_MODEL_CATALOG.length, 26);
  assert.equal(inferPhysicsModelKey({ title: '光滑斜面滑块受磁场作用', ocrText: '导轨与碰撞' }), '待归类');
  assert.equal(inferPhysicsModelKey({ mistakeCardExt: { leadModel: '导轨棒与线框' } }), '导轨棒与线框');
  assert.equal(inferPhysicsModelKey({ mistakeCardExt: { leadModel: '无模型' } }), '无模型题');

  // 6. schema.js：不再注入 placeholder: true 假白板标签
  const normRes = normalizeProblem({
    meta: { id: 'p-wb', type: 'calculation', subject: 'physics', domain: 'mechanics', title: '空审计题' },
    problem: { sentences: [{ id: 'S1', text: '光滑斜面滑块下滑。' }] },
    calculation: { audit: [{ step: 1, questions: [{ qid: 'Q1', prompt: '审题' }] }] },
  });
  assert.equal(normRes.ok, true);
  assert.equal((normRes.data.problem?.whiteboard || []).some((x) => x.placeholder), false);
  assert.equal((normRes.data.calculation.audit[0].questions[0].unlockTags || []).some((x) => x.placeholder), false);

  // 7. deep-workbench.js + five-step-anatomy.js：通用预设动图明确标注「通用原理示意（参数非本题）」
  const vis = resolveInteractiveVisualForProblem({
    id: 'p-preset-vis',
    subject: 'physics',
    title: '水平传送带问题',
    mistakeCardExt: { leadModel: '传送带' },
  });
  assert.ok(vis && vis.source === 'preset');
  assert.equal(vis.isGenericSchematic, true);
  assert.equal(vis.schematicBadge, '通用原理示意（参数非本题）');
  assert.ok(read('src/components/five-step-anatomy.js').includes('通用原理示意（参数非本题）'));
});

console.log('\n[2] V2.0 唯一权威封闭词典验收');

await test('物理 25+1 封闭模型库按角色分组完整（6核心主角 / 4大卡接口 / 3独立小题 / 4小卡接口 / 8专题 / 1无模型题）与 4 类卡点', () => {
  assert.equal(DICTIONARY_VERSION, 'v2.0');
  assert.equal(PHYSICS_MODELS.length, 26);
  assert.equal(PHYSICS_MODELS.filter((m) => m.role === 'lead').length, 6);
  assert.equal(PHYSICS_MODELS.filter((m) => m.tier === 'major_interface').length, 4);
  assert.equal(PHYSICS_MODELS.filter((m) => m.role === 'standalone').length, 3);
  assert.equal(PHYSICS_MODELS.filter((m) => m.tier === 'minor_interface').length, 4);
  assert.equal(PHYSICS_MODELS.filter((m) => m.role === 'topic').length, 8);
  assert.equal(PHYSICS_MODELS.filter((m) => m.role === 'nomodel').length, 1);
  assert.deepEqual(NO_MODEL_SUBFAMILIES, ['纯运动学', '图像即模型', '新情境与超定条件']);
  assert.equal(resolveClosedPhysicsModel('单摆'), '单摆');
  assert.equal(resolveClosedPhysicsModel('无模型题'), '无模型题');
  assert.equal(resolveClosedPhysicsModel('牛顿定律'), null);

  assert.deepEqual(
    PHYSICS_FAULTS.map((f) => [f.code, f.label]),
    [
      ['P1_model', '认不出模型'],
      ['P2_process', '切不对过程（切少/切多/切错位/忘衔接）'],
      ['P3_tool', '选错工具'],
      ['P4_calc', '算错'],
    ]
  );
  assert.equal(PHYSICS.models.length, 26);
});

await test('数学诊断词典独立建立（与物理 P1~P4 解耦）：五格归因 + 10 类运算故障 + 全仓禁词拦截', () => {
  assert.deepEqual(
    getPathologiesForSubject('math').map((p) => p.code),
    ['A_knowledge', 'B_retrieval', 'C_execution'],
    '数学病灶选项必须严格排除物理 P1~P4'
  );
  assert.equal(MATH_FIVE_GRIDS.length, 5);
  assert.deepEqual(MATH_FIVE_GRIDS.map((g) => g.key), ['knowledge', 'calc', 'reading', 'writing', 'retrieval']);
  assert.deepEqual(MATH_CALC_FAULTS, [
    '掉负号', '通分忘乘', '漏项', '指数错', '约分错',
    '根式错', '抄错行', '代入错', '平方忘平方', '下标错位',
  ]);
  assert.deepEqual(MATH.diagnosis.readingFaults, ['漏读', '误读', '脑补', '错位']);
  assert.deepEqual(MATH.diagnosis.writingFaults, ['缺综上', '缺n=1', '缺Δ>0', '缺相交', '缺取等']);
  assert.deepEqual(MATH.diagnosis.retrievalFaults, ['没念头', '走两步卡住未换刀']);

  for (const w of ['粗心', '马虎', '大意', '没看清']) {
    assert.ok(BANNED_FAULT_WORDS.includes(w));
    assert.equal(containsBannedFaultWord(`这次是因为${w}`), true);
    assert.equal(validateMistakeFaultText(`因为${w}算错了`).ok, false, `mistake-remedy 必须拦截禁词「${w}」`);
    assert.throws(() => saveQuickActionMistake({ subject: 'math', action: `${w}丢分` }), /禁用/);
  }
  assert.equal(validateMistakeFaultText('移项掉负号导致判别式算错').ok, true);
});

await test('语文词典纠偏统一：现代文 9 反常（极简纯中文标签，后台编码 R1~R9）+ 9 母题 + 情感色谱 + 阅读十类错因 A~J + 文言三大体裁', () => {
  const anomalies = CHINESE.readingLayer.anomalies;
  assert.equal(anomalies.length, 9);
  assert.deepEqual(
    anomalies.map((a) => a.code),
    ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9'],
    '后台 R1~R9 编码协议保持不变'
  );
  assert.deepEqual(
    anomalies.map((a) => a.short),
    ['搭配反常', '详略反常', '拟人称谓', '重复反常', '句式反常', '多余动作', '逻辑反常', '用词分量', '叙述层反常']
  );
  assert.ok(
    anomalies.every((a) => a.label === a.name && a.label === a.short && /^[\u4e00-\u9fa5]{4,5}$/.test(a.label)),
    '前端标签必须统一为 4~5 字纯中文，不含单字代号与 R1~R9 前缀'
  );
  assert.ok(anomalies.every((a) => a.note && a.anchor), '九类反常均须补齐完整定义与识别锚点');
  assert.equal(CHINESE.readingLayer.modernThemes.length, 9);
  assert.ok(CHINESE.readingLayer.emotionSpectrum.length >= 4);

  const faults = CHINESE.deliveryLayer.faults;
  assert.deepEqual(
    faults.map((f) => `${f.code}:${f.name}`),
    [
      'A:没读懂', 'B:没看见反常', 'C:方向答反', 'D:没读题干', 'E:格子不全',
      'F:点不独立', 'G:可见度低', 'H:跑出画线范围', 'I:字数失控', 'J:时间崩盘',
    ]
  );

  assert.equal(CLASSICAL_GENRES.length, 3);
  assert.deepEqual(CLASSICAL_GENRES.map((g) => g.key), ['biography', 'argument', 'narrative']);
  assert.equal(normalizeClassicalGenre('M1_refute_build'), 'argument');
  assert.equal(normalizeClassicalGenre('C2'), 'argument');
  assert.equal(normalizeClassicalGenre('M7_narrative'), 'biography');
  assert.equal(normalizeClassicalGenre('M3_event_allegory'), 'narrative');
  assert.equal(normalizeClassicalGenre('未知'), '');
});

console.log('\n[3] Day 0 / Day 1 调度边界 + 启动期纠偏 + 单卡墓碑删除');

await test('Day 0 录入的 A 类概念卡与文言考点：当天仅进「当天快刷」，绝不出现在「4 轮记忆复习」，第 1 轮严格为 +1 天', async () => {
  const now = new Date('2026-12-14T10:30:00+08:00').getTime();
  const tomorrow = startOfDay(now) + DAY;

  const cardA = await saveQuickConceptCard(
    { subject: 'physics', model: '导轨棒与线框', question: '双棒无外力动量守恒条件？', answer: '等宽光滑水平导轨且合外安培力为零' },
    { now }
  );
  assert.equal(cardA.nextDue, tomorrow, 'Day 0 A 类概念卡第 1 轮到期日必须严格为 录入日 + 1 天');

  const passage = await saveClassicalPassage({
    title: '《岳阳楼记》测试',
    rawText: '先天下之忧而忧，后天下之乐而乐。',
    points: [{ term: '先', category: 'huoyong', sentence: '先天下之忧而忧', meaning: '在……之前' }],
  });
  const pt = await db.get('classicalPoints', passage.pointIds[0]);
  const ptToday = { ...pt, createdAt: now, startAt: now, nextDue: tomorrow };
  assert.equal(pt.nextDue, startOfDay(pt.startAt) + DAY, 'Day 0 新建文言考点 nextDue 必须为 录入日 + 1 天');

  const flashDay0 = buildTodayFlashQueues({ cards: [cardA], classicalPoints: [ptToday], now });
  assert.equal(flashDay0.physics.length, 1, 'Day 0 A 类概念卡应进入当天快刷');
  assert.equal(flashDay0.chinese.length, 1, 'Day 0 文言考点应进入当天快刷');

  const memDay0 = buildFourRoundMemoryQueues({ cards: [cardA], classicalPoints: [{ ...ptToday, day0Done: true }], now });
  assert.equal(memDay0.physics.length, 0, 'Day 0 录入的 A 类概念卡绝不得在当天出现在 4 轮记忆复习');
  assert.equal(memDay0.chinese.length, 0, 'Day 0 录入的文言考点绝不得在当天出现在 4 轮记忆复习');

  // 次日（Day 1）正常进入 4 轮记忆复习且到期
  const memDay1 = buildFourRoundMemoryQueues({ cards: [cardA], classicalPoints: [{ ...ptToday, day0Done: true }], now: tomorrow + 3600_000 });
  assert.equal(memDay1.physics.length, 1);
  assert.equal(memDay1.physics[0]._isDue, true);
  assert.equal(memDay1.chinese.length, 1);
  assert.equal(memDay1.chinese[0]._isDue, true);
});

await test('Day 0 录入的理数 B 类错题：当天仅建档不进快刷、不进当天裸题盲测，第 1 轮到期日严格设为 录入日 + 1 天', async () => {
  const now = new Date('2026-12-14T11:00:00+08:00').getTime();
  const tomorrow = startOfDay(now) + DAY;

  const prob = await saveQuickMistakeCard(
    {
      subject: 'math',
      title: '导数同构压轴题',
      stem: '已知 $e^x - a\\ln x \\ge 0$ 恒成立，求 $a$ 范围。',
      leadModel: '导数同构与指对放缩',
      pathology: 'B_retrieval',
      wrongChain: '硬求二阶导卡死',
      rightChain: '化为 $x + \\ln x$ 同构单调函数',
    },
    { now }
  );
  const rev = await db.get('reviews', prob.id);
  assert.equal(rev.nextDue, tomorrow, 'Day 0 B 类错题第 1 轮到期日必须严格为 录入日 + 1 天');

  const flashDay0 = buildTodayFlashQueues({ problems: [prob], cards: [], now });
  assert.equal(flashDay0.counts.total, 0, 'B 类错题绝不进入当天快刷');

  const retDay0 = buildRetrievalRoundQueues({ problems: [prob], reviews: [rev], subject: 'math', now });
  assert.equal(retDay0.r1.length, 0, 'Day 0 当天录入的 B 类错题不强制进入当天第 1 轮裸题盲测');

  const retDay1 = buildRetrievalRoundQueues({ problems: [prob], reviews: [rev], subject: 'math', now: tomorrow + 3600_000 });
  assert.equal(retDay1.r1.length, 1, '次日（Day 1）B 类错题正常进入第 1 轮裸题快辨');
  assert.equal(retDay1.r1[0].due, true);
});

await test('启动期旧数据自动纠偏：录入日期===今天且第 1 轮未完成的到期今天记录自动顺延至明天（幂等）', async () => {
  const now = new Date('2026-12-14T14:00:00+08:00').getTime();
  const todayStart = startOfDay(now);
  const tomorrowStart = todayStart + DAY;

  await db.put('cards', {
    id: 'bad-d0-card',
    subject: 'physics',
    q: '旧数据卡',
    a: '答案',
    round: 0,
    totalRounds: 4,
    createdAt: todayStart + 1000,
    nextDue: todayStart,
    inReview: true,
    reviewStatus: 'active',
    isReserve: false,
    mastered: false,
  });
  await db.put('classicalPoints', {
    id: 'bad-d0-pt',
    passageId: 'p-x',
    term: '固',
    meaning: '本来',
    round: 0,
    totalRounds: 4,
    createdAt: todayStart + 2000,
    nextDue: todayStart,
    day0Done: false,
    inReview: true,
    reviewStatus: 'active',
    isReserve: false,
  });
  await db.put('problems', { id: 'bad-d0-prob', subject: 'math', title: '今日旧错题', createdAt: todayStart + 3000, isReserve: false });
  await db.put('reviews', {
    problemId: 'bad-d0-prob',
    round: 0,
    totalRounds: 3,
    startAt: todayStart + 3000,
    nextDue: todayStart,
    inReview: true,
    reviewStatus: 'active',
    isReserve: false,
  });

  const first = await remediateDay0Schedule({ now });
  assert.ok(first.cardsDeferred >= 1);
  assert.ok(first.pointsDeferred >= 1);
  assert.ok(first.reviewsDeferred >= 1);
  assert.equal((await db.get('cards', 'bad-d0-card')).nextDue, tomorrowStart);
  assert.equal((await db.get('classicalPoints', 'bad-d0-pt')).nextDue, tomorrowStart);
  assert.equal((await db.get('reviews', 'bad-d0-prob')).nextDue, tomorrowStart);

  // 幂等验证：再次执行零修改
  const second = await remediateDay0Schedule({ now: now + 5000 });
  assert.equal(second.day0Deferred, 0);
});

await test('认知自测本与 4 轮卡片单卡「删除」按钮 + 墓碑防回弹闭环', async () => {
  await db.put('cards', { id: 'del-card-1', subject: 'physics', q: '待删卡', a: '答', createdAt: Date.now() });
  await db.deleteCard('del-card-1', { confirmed: true });
  assert.equal(await db.get('cards', 'del-card-1'), undefined);
  const tombs1 = await db.getTombstones();
  assert.equal(tombs1.has('cards:del-card-1'), true, '删卡必须写入 cards 墓碑');

  // 同步导入远端旧快照不得让已删卡片复活
  await db.importAll({ stores: { cards: [{ id: 'del-card-1', subject: 'physics', q: '复活测试', a: '旧' }] } }, { silent: true });
  assert.equal(await db.get('cards', 'del-card-1'), undefined, '云端合并不得让带墓碑的卡片回弹');

  const pas = await saveClassicalPassage({
    title: '删词测试篇',
    rawText: '故曰弊在赂秦。',
    points: [{ term: '弊', category: 'shici', sentence: '故曰弊在赂秦。', meaning: '弊病' }],
  });
  const ptId = pas.pointIds[0];
  await deleteClassicalPoint(ptId, { confirmed: true });
  assert.equal(await db.get('classicalPoints', ptId), undefined);
  const tombs2 = await db.getTombstones();
  assert.equal(tombs2.has(`classicalPoints:${ptId}`), true, '删文言考点必须写入 classicalPoints 墓碑');

  // UI 删除按钮存在性检查
  assert.ok(read('src/views/library/cards.js').includes("'data-testid': 'card-delete-btn'"));
  assert.ok(read('src/views/train/index.js').includes("'data-testid': 'memory-card-delete-btn'"));
});

console.log('\n[4] 红线核验');

await test('full_md_books.json SHA256 与 614 张原图完好无损', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'));
  const sha = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgs = fs.readdirSync(path.join(ROOT, 'assets/bank/images')).filter((f) => f.endsWith('.webp'));
  assert.equal(imgs.length, 614);
});

console.log(`\n通过 ${passed} 项 V2.0 Batch 1 验收断言`);
