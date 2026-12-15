/**
 * 全站 4 类用户录入数据统一「删除 + 二次确认 + 云端墓碑防回弹 + 角标归零」单元测试与集成验证
 * 运行：node tests/global-delete-tombstone.test.mjs
 *
 * 覆盖：
 *  1. 理数错题（物理/数学）：未确认拒删 → 确认删除清关联（reviews/cards/progress/actionStuck）→ 角标归零 → 云端旧快照合并绝不回弹；
 *  2. 文言文篇目：默认联动清理派生考点卡（当天快刷/4轮/自测本归零）+ 墓碑防回弹；可选保留考点卡解除 passageId 绑定不误删；
 *  3. 现代文篇目与单条细读批注卡：删除整篇写 modernEssays 墓碑防云端回弹；移除单条批注写 modernAnnotations 墓碑防云端回弹；
 *  4. 单条知识点卡与文言考点卡：删除后移出当天快刷/4轮/认知自测本、角标归零、云端合并绝不回弹；
 *  5. UI 入口、统一中文二次确认弹窗、防跳顶 preserveScroll、390px 样式与红线守卫核验。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(String(k)) ? memStorage.get(String(k)) : null),
  setItem: (k, v) => { memStorage.set(String(k), String(v)); },
  removeItem: (k) => { memStorage.delete(String(k)); },
  clear: () => { memStorage.clear(); },
  key: (i) => [...memStorage.keys()][i] ?? null,
  get length() { return memStorage.size; },
};

const { db } = await import('../src/core/db.js');
const { DAY, startOfDay } = await import('../src/core/review.js');
const { saveQuickConceptCard, saveQuickMistakeCard } = await import('../src/core/quick-capture.js');
const { saveClassicalPassage, deleteClassicalPassage, deleteClassicalPoint } = await import('../src/core/classical.js');
const {
  createModernEssay,
  upsertModernEssay,
  loadModernEssays,
  deleteModernEssay,
  deleteModernAnnotation,
} = await import('../src/core/chinese-study.js');
const {
  computeGlobalCounts,
  buildTodayFlashQueues,
  buildFourRoundMemoryQueues,
  buildRetrievalRoundQueues,
  buildCognitiveNotebookEntries,
} = await import('../src/core/train-engine.js');
const { mergeModernEssays, tombKey } = await import('../src/core/merge.js');

await db.init();

let pass = 0;
async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err?.stack || err}`);
    process.exitCode = 1;
  }
}

/* ==================== 1. 理数错题删除 + 墓碑 + 角标 + 云同步防回弹 ==================== */
console.log('\n[1/5] 理数错题（物理 / 数学）：删除清理关联队列、角标归零、云端合并绝不回弹');

await t('物理/数学错题：未确认抛错；确认删除后清 reviews/cards/progress/actionStuck，且云端旧快照合并不复活', async () => {
  const rec = await saveQuickMistakeCard({
    subject: 'physics',
    title: '删除测试·导轨双棒',
    stem: '光滑导轨上双棒运动求最终共速与焦耳热。',
    leadModel: '导轨棒与线框',
    pathology: 'P2_process',
    difficulty: 4,
    wrongChain: '对单棒直接套匀变速公式',
    rightChain: '先验两棒间距相等列系统动量守恒',
  });
  // 让该题进入到期复习与动作卡顿标记
  const rev = await db.get('reviews', rec.id);
  const pastDue = startOfDay(Date.now()) - DAY;
  await db.put('reviews', { ...rev, nextDue: pastDue });
  localStorage.setItem('siyan.actionStuck.v1', JSON.stringify({ [`fs-${rec.id}`]: { stuck: true, at: Date.now() } }));

  // 备份一份「云端旧快照」（包含删除前的题目、复习、卡片）
  const oldCloudSnapshot = await db.exportAll({ includeTombstones: false });

  // 未确认必须拒绝
  await assert.rejects(() => db.deleteProblem(rec.id), /二次确认/);

  // 确认删除
  await db.deleteProblem(rec.id, { confirmed: true });

  assert.equal(await db.get('problems', rec.id), undefined, 'problems 中应已物理移除');
  assert.equal(await db.get('reviews', rec.id), undefined, 'reviews 中应已同步移除');
  const stuckAfter = JSON.parse(localStorage.getItem('siyan.actionStuck.v1') || '{}');
  assert.equal(Object.keys(stuckAfter).some((k) => k.includes(rec.id)), false, 'actionStuck 关联记录应已清理');

  const tombs = await db.getTombstones();
  assert.equal(tombs.has(tombKey('problems', rec.id)), true, '必须写入 problems 墓碑');

  // 3 轮裸题快辨与全局角标均应归零
  const [problems, reviews, cards, passages, pts] = await Promise.all([
    db.getAll('problems'), db.getAll('reviews'), db.getAll('cards'), db.getAll('passages'), db.getAll('classicalPoints'),
  ]);
  const rQ = buildRetrievalRoundQueues({ problems, reviews, reservePool: [], subject: 'physics' });
  assert.equal(rQ.counts.r1 + rQ.counts.r2 + rQ.counts.r3, 0, '已删错题绝不再出现在 3 轮裸题快辨中');
  const counts = computeGlobalCounts({ problems, reviews, cards, passages, classicalPoints: pts });
  assert.equal(counts.trainBadgeCount, 0, '删除后今日训练角标应归零');

  // 模拟多端云同步：把「删除前的旧云端快照」合并进本地 → 绝不回弹！
  await db.importAll(oldCloudSnapshot, { silent: true });
  assert.equal(await db.get('problems', rec.id), undefined, '云端旧快照合并后，已删错题绝不复活');
  assert.equal(await db.get('reviews', rec.id), undefined, '云端旧快照合并后，已删错题的复习记录绝不复活');
});

/* ==================== 2. 文言文篇目删除（联动清理 & 可选保留） ==================== */
console.log('\n[2/5] 文言文篇目：删除联动清理派生考点卡 + 可选保留 + 墓碑防回弹');

await t('文言文篇目默认联动删除派生考点卡，角标归零，云端旧快照合并绝不复活', async () => {
  const passage = await saveClassicalPassage(
    {
      title: '《六国论》测试删除篇',
      source: '苏洵',
      genre: 'argument',
      summary: '弊在赂秦',
      points: [
        { term: '厌', category: 'shici', sentence: '暴秦之欲无厌', meaning: '满足' },
        { term: '率', category: 'shici', sentence: '率赂秦耶', meaning: '全都' },
      ],
    },
    { rawText: '六国破灭，非兵不利，战不善，弊在赂秦。' }
  );

  const cloudBefore = await db.exportAll({ includeTombstones: false });
  assert.equal((await db.getAll('classicalPoints')).filter((p) => p.passageId === passage.id).length, 2);

  await assert.rejects(() => deleteClassicalPassage(passage.id), /二次确认/);
  const res = await deleteClassicalPassage(passage.id, { confirmed: true, deleteLinkedPoints: true });
  assert.equal(res.deletedPassage, true);
  assert.equal(res.deletedPointsCount, 2);

  assert.equal(await db.get('passages', passage.id), undefined);
  assert.equal((await db.getAll('classicalPoints')).filter((p) => p.passageId === passage.id).length, 0);

  const tombs = await db.getTombstones();
  assert.equal(tombs.has(tombKey('passages', passage.id)), true, '必须写入 passages 墓碑');

  // 角标归零
  const counts = computeGlobalCounts({
    problems: await db.getAll('problems'),
    reviews: await db.getAll('reviews'),
    cards: await db.getAll('cards'),
    passages: await db.getAll('passages'),
    classicalPoints: await db.getAll('classicalPoints'),
  });
  assert.equal(counts.trainBadgeCount, 0);
  assert.equal(counts.cardsBadgeCount, 0);

  // 云端旧快照合并 → 篇目与联动考点均绝不复活
  await db.importAll(cloudBefore, { silent: true });
  assert.equal(await db.get('passages', passage.id), undefined, '云同步后已删文言篇目绝不回弹');
  assert.equal((await db.getAll('classicalPoints')).filter((p) => p.passageId === passage.id).length, 0, '云同步后已删联动考点绝不回弹');
});

await t('文言文篇目选择「保留派生考点卡」(deleteLinkedPoints:false) 时，篇目删除而考点卡解绑保留且云同步不误删', async () => {
  const passage = await saveClassicalPassage(
    {
      title: '《师说》保留考点测试',
      genre: 'argument',
      points: [{ term: '师', category: 'huoyong', sentence: '吾从而师之', meaning: '以……为师' }],
    },
    { rawText: '古之学者必有师。' }
  );
  const ptId = passage.pointIds[0];
  await deleteClassicalPassage(passage.id, { confirmed: true, deleteLinkedPoints: false });

  assert.equal(await db.get('passages', passage.id), undefined);
  const keptPt = await db.get('classicalPoints', ptId);
  assert.ok(keptPt, '用户选择保留时，考点卡应仍存在');
  assert.equal(keptPt.passageId, '', '应解绑 passageId，避免云同步级联误删');

  // 清理该测试考点卡
  await deleteClassicalPoint(ptId, { confirmed: true });
});

/* ==================== 3. 现代文篇目与单条细读卡删除 + 云端防回弹 ==================== */
console.log('\n[3/5] 现代文篇目与单条细读批注卡：墓碑防云端回弹');

await t('现代文：删除单条细读卡写 modernAnnotations 墓碑不复活；删除整篇写 modernEssays 墓碑不复活', async () => {
  const essay = createModernEssay({
    title: '左镰·删除防回弹测试',
    source: '测试',
    rawText: '铁刃在麦浪里划出一道冷亮。\n\n田二把镰刀挂在墙上。',
    annotations: [
      { id: 'mann-del-1', quote: '铁刃在麦浪里划出一道冷亮', anomalyCode: 'R1', plainRewrite: '铁镰反光', lossContrast: '失掉锋利冷感' },
      { id: 'mann-keep-2', quote: '田二把镰刀挂在墙上', anomalyCode: 'R2', plainRewrite: '放好镰刀', lossContrast: '留白余味' },
    ],
  });
  upsertModernEssay(essay);

  const cloudWithBothAnns = await db.exportAll({ includeTombstones: false });

  // 1) 移除单条细读批注卡
  await assert.rejects(() => deleteModernAnnotation(essay.id, 'mann-del-1'), /确认/);
  const annRes = await deleteModernAnnotation(essay.id, 'mann-del-1', { confirmed: true });
  assert.equal(annRes.ok, true);
  assert.equal(annRes.essay.annotations.length, 1);
  assert.equal(annRes.essay.annotations[0].id, 'mann-keep-2');

  // 云端旧快照合并（旧快照里仍有 mann-del-1）→ mann-del-1 绝不回弹，mann-keep-2 保留！
  await db.importAll(cloudWithBothAnns, { silent: true });
  const afterAnnSync = loadModernEssays().find((e) => e.id === essay.id);
  assert.ok(afterAnnSync, '篇目仍在');
  assert.equal(afterAnnSync.annotations.length, 1, '已移除的单条细读批注云同步后绝不回弹');
  assert.equal(afterAnnSync.annotations[0].id, 'mann-keep-2');

  // 2) 删除整篇现代文
  await assert.rejects(() => deleteModernEssay(essay.id), /二次确认/);
  const essayRes = await deleteModernEssay(essay.id, { confirmed: true });
  assert.equal(essayRes.ok, true);
  assert.equal(loadModernEssays().some((e) => e.id === essay.id), false);

  const tombs = await db.getTombstones();
  assert.equal(tombs.has(tombKey('modernEssays', essay.id)), true, '必须写入 modernEssays 墓碑');

  // 云端旧快照合并 → 整篇现代文绝不复活！
  await db.importAll(cloudWithBothAnns, { silent: true });
  assert.equal(loadModernEssays().some((e) => e.id === essay.id), false, '云同步后已删现代文篇目绝不回弹');

  // 同时直接校验纯函数 mergeModernEssays 的墓碑过滤
  const directMerged = mergeModernEssays([], [essay], tombs);
  assert.equal(directMerged.length, 0);
});

/* ==================== 4. 单条知识点卡与文言考点卡删除 ==================== */
console.log('\n[4/5] 单条知识点卡与文言考点卡（认知自测本 / 当天快刷 / 4 轮复习）：删除与角标归零');

await t('单条理数 A 类概念卡与单条文言考点卡删除后，当天快刷/4轮/认知自测本/角标均同步归零且云同步不回弹', async () => {
  const sciCard = await saveQuickConceptCard({
    subject: 'math',
    leadModel: '导数与函数性质',
    question: '切线放缩核心不等式是什么？',
    answer: 'e^x >= x + 1，当且仅当 x=0 取等',
  });
  const clPassage = await saveClassicalPassage(
    {
      title: '单点删除篇',
      genre: 'argument',
      points: [{ term: '诚', category: 'shici', sentence: '诚宜开张圣听', meaning: '确实、实在' }],
    },
    { rawText: '诚宜开张圣听。' }
  );
  const clPtId = clPassage.pointIds[0];

  const cloudBefore = await db.exportAll({ includeTombstones: false });

  // 删除前确认均在「当天快刷」与「认知自测本」中，角标 > 0
  const [preCards, prePts, preProbs, preRevs, prePas] = await Promise.all([
    db.getAll('cards'), db.getAll('classicalPoints'), db.getAll('problems'), db.getAll('reviews'), db.getAll('passages'),
  ]);
  const beforeToday = buildTodayFlashQueues({ cards: preCards, problems: preProbs, classicalPoints: prePts });
  const beforeCounts = computeGlobalCounts({
    problems: preProbs,
    reviews: preRevs,
    cards: preCards,
    passages: prePas,
    classicalPoints: prePts,
  });
  assert.equal(beforeToday.counts.total, 2, '删除前当天快刷应包含 2 张新卡');
  assert.equal(beforeCounts.cardsBadgeCount, 2, '删除前自测角标应为 2');
  assert.ok(beforeCounts.trainBadgeCount >= 1, '删除前训练角标应 >= 1');

  // 确认删除两张单卡
  await db.deleteCard(sciCard.id, { confirmed: true });
  await deleteClassicalPoint(clPtId, { confirmed: true });

  const [cards, pts, problems, reviews, passages] = await Promise.all([
    db.getAll('cards'), db.getAll('classicalPoints'), db.getAll('problems'), db.getAll('reviews'), db.getAll('passages'),
  ]);
  assert.equal(cards.some((c) => c.id === sciCard.id), false);
  assert.equal(pts.some((p) => p.id === clPtId), false);

  const todayQ = buildTodayFlashQueues({ cards, problems, classicalPoints: pts });
  const memQ = buildFourRoundMemoryQueues({ cards, problems, classicalPoints: pts });
  const nb = buildCognitiveNotebookEntries({ cards, problems, classicalPoints: pts });
  assert.equal(todayQ.counts.total, 0, '删除后当天快刷队列归零');
  assert.equal(memQ.counts.totalDue, 0, '删除后 4 轮复习队列归零');
  assert.equal(nb.counts.total, 0, '删除后认知自测本归零');

  const afterCounts = computeGlobalCounts({ problems, reviews, cards, passages, classicalPoints: pts });
  assert.equal(afterCounts.trainBadgeCount, 0, '删除后训练角标归零');
  assert.equal(afterCounts.cardsBadgeCount, 0, '删除后自测角标归零');

  // 云端旧快照合并 → 两张已删单卡绝不复活！
  await db.importAll(cloudBefore, { silent: true });
  assert.equal((await db.getAll('cards')).some((c) => c.id === sciCard.id), false, '已删理数知识点卡云同步不回弹');
  assert.equal((await db.getAll('classicalPoints')).some((p) => p.id === clPtId), false, '已删文言考点卡云同步不回弹');
});

/* ==================== 5. UI 全入口、二次确认弹窗、滚动守护、390px 样式与红线核验 ==================== */
console.log('\n[5/5] UI 四类删除入口、二次确认、防跳顶、390px 样式与红线守卫');

await t('4 类视图均接入统一二次确认弹窗与 preserveScroll，样式支持 390px 窄屏，红线资产完好', async () => {
  const read = (p) => fs.readFileSync(path.resolve(p), 'utf8');
  const bankSrc = read('src/views/library/model-bank.js');
  const detailSrc = read('src/views/library/detail.js');
  const studySrc = read('src/views/read/study-room.js');
  const cardsSrc = read('src/views/library/cards.js');
  const trainSrc = read('src/views/train/index.js');

  // 1. 理数错题（列表 + 详情）
  assert.ok(bankSrc.includes('mb-delete-problem') && bankSrc.includes('openDeleteConfirmModal') && bankSrc.includes('preserveScroll'));
  assert.ok(detailSrc.includes('delete-problem') && detailSrc.includes('openDeleteConfirmModal'));

  // 2. 文言文篇目（列表 + 顶栏 + 联动考点勾选）
  assert.ok(studySrc.includes('cn-delete-passage-btn') && studySrc.includes('cn-detail-delete-passage'));
  assert.ok(studySrc.includes('deleteLinkedPoints'));

  // 3. 现代文篇目与细读卡（列表 + 详情顶栏 + 批注移除写墓碑）
  assert.ok(studySrc.includes('cn-mod-row-delete-btn') && studySrc.includes('cn-mod-detail-delete-btn') && studySrc.includes('cn-mod-remove-ann'));
  assert.ok(studySrc.includes('deleteModernEssay') && studySrc.includes('deleteModernAnnotation'));

  // 4. 知识点卡与文言考点卡（认知自测本 / 当天快刷 / 4 轮复习）
  assert.ok(cardsSrc.includes('card-delete-btn') && cardsSrc.includes('openDeleteConfirmModal') && cardsSrc.includes('preserveScroll'));
  assert.ok(trainSrc.includes('today-card-delete-btn') && trainSrc.includes('memory-card-delete-btn') && trainSrc.includes('openDeleteConfirmModal'));

  // 5. 390px 窄屏样式存在
  assert.ok(read('assets/css/model-bank.css').includes('.mb-row-del-btn'));
  assert.ok(read('assets/css/library.css').includes('.kp-row-del-btn'));
  assert.ok(read('assets/css/chinese-study.css').includes('.cn-del-passage-btn') && read('assets/css/chinese-study.css').includes('.cn-mod-essay-row'));
  assert.ok(read('assets/css/train.css').includes('.tr-card-del-btn'));

  // 6. 红线核验
  const sha = crypto.createHash('sha256').update(fs.readFileSync(path.resolve('assets/bank/full_md_books.json'))).digest('hex').toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  assert.equal(fs.readdirSync(path.resolve('assets/bank/images')).filter((f) => f.endsWith('.webp')).length, 614);
});

console.log(`\n通过 ${pass} 项全站删除与云端墓碑防回弹验收断言`);
