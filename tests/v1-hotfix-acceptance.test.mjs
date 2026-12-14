/**
 * 本地浏览器验收 4 项严重体验 Bug 修复 —— 自动化单元测试
 * 覆盖：
 * 1. 语文精读室「跳过自检，直接入 4 轮」（含零选词自动收录）与已入队状态重置闭环；
 * 2. 今日训练台「理数 A 类闪卡」与「语文 4 轮复习」彻底队列隔离（按篇归组、严禁混排）；
 * 3. 单点训练自由勾选、换一批锁定已选题、按勾选列表生成 A4 2×3 打印页与独立预览文档；
 * 4. 文言文脏数据清洗（HTML 注释 / 页码噪音）、文首文末习题选项剥离、纯净原文置顶与动态线索提取。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const _ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (_ls.has(k) ? _ls.get(k) : null),
  setItem: (k, v) => _ls.set(k, String(v)),
  removeItem: (k) => _ls.delete(k),
  clear: () => _ls.clear(),
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const { db } = await import('../src/core/db.js');
const { DAY, startOfDay } = await import('../src/core/review.js');
const {
  cleanRawClassicalText,
  parseClassicalStudyDocument,
  extractDynamicParagraphClues,
  loadParaSelfNotes,
  saveParaSelfNote,
  enrollPassageDirectToFourRound,
  resetPassageEnrollment,
  createPauseNote,
} = await import('../src/core/chinese-study.js');
const {
  selectActionDrillBatch,
  filterSelectedActionItems,
  partitionTrainingFlashcardQueues,
  buildActionSheet2x3PrintHtml,
} = await import('../src/core/train-engine.js');
const { buildStandalonePrintDocument } = await import('../src/core/print-engine.js');

await db.init();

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

const NOW = new Date(2026, 11, 13, 20, 30, 0).getTime();

console.log('\n[1] 语文精读室：跳过自检直接入 4 轮 & 状态重置闭环');

await t('零选词篇目点击「跳过自检，直接入 4 轮」：宁缺毋滥绝不伪造假词；有真实考点时准确排入 1/3/7/15 天 4 轮轨', async () => {
  const pid = 'cl-zero-words';
  const passage = {
    id: pid,
    title: '《六国论》节选',
    rawText: '六国破灭，非兵不利，战不善，弊在赂秦。赂秦而力亏，破灭之道也。然则诸侯之地有限，暴秦之欲无厌。',
    pointIds: [],
    todayDrilled: false,
    createdAt: NOW,
  };
  await db.put('passages', passage);

  // 零选词时严禁拿虚词充实词或截首句造假
  const emptyRes = await enrollPassageDirectToFourRound(passage, [], NOW);
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.autoCreated, 0);
  assert.equal(emptyRes.reason, 'no-points');

  // 录入真实核心考点后，跳过自检准确排入 4 轮轨（第 1 轮到期日为 录入日 + 1 天）
  const realPt = {
    id: `${pid}-pt-1`,
    passageId: pid,
    passageTitle: passage.title,
    term: '弊',
    category: 'shici',
    sentence: '六国破灭，非兵不利，战不善，弊在赂秦。',
    meaning: '弊病、困顿',
    day0Done: false,
    round: 0,
    totalRounds: 4,
    startAt: NOW,
    nextDue: startOfDay(NOW) + DAY,
    history: [],
  };
  await db.put('classicalPoints', realPt);
  await db.put('passages', { ...passage, pointIds: [realPt.id] });

  const res = await enrollPassageDirectToFourRound(passage, [realPt], NOW);
  assert.equal(res.ok, true);
  assert.equal(res.autoCreated, 0);
  assert.equal(res.count, 1);

  const savedPts = (await db.getAll('classicalPoints')).filter((p) => p.passageId === pid);
  assert.equal(savedPts.length, 1);
  assert.ok(savedPts.every((p) => p.day0Done === true && p.inReview === true && p.nextDue === startOfDay(NOW) + DAY));
  assert.equal((await db.get('passages', pid)).todayDrilled, true);
});

await t('已入队篇目点击「✓ 已入 4 轮（点此重置状态）」：准确回退为未入队并带防回弹时间戳', async () => {
  const pid = 'cl-zero-words';
  const res = await resetPassageEnrollment(pid, NOW + 5000);
  assert.equal(res.ok, true);
  assert.ok(res.count >= 1);

  const pts = (await db.getAll('classicalPoints')).filter((p) => p.passageId === pid);
  assert.ok(pts.every((p) => p.day0Done === false && p.inReview === false && p.reviewStatus === 'not_enrolled'));
  assert.ok(pts.every((p) => p.reviewUpdatedAt === NOW + 5000 && p.clearedFields?.skippedBlind === NOW + 5000));
  assert.equal((await db.get('passages', pid)).todayDrilled, false);

  const viewSrc = read('src/views/read/study-room.js');
  assert.ok(viewSrc.includes('✓ 已入 4 轮（点此重置状态）'));
  assert.ok(viewSrc.includes("'data-testid': 'cn-reset-enrollment'"));
});

console.log('\n[2] 今日训练台：理数 A 类闪卡 vs 语文 4 轮复习彻底队列隔离');

await t('partitionTrainingFlashcardQueues 严禁跨学科混排，语文按篇目归组且各自独立计数', async () => {
  const cards = [
    { id: 'c-phy', subject: 'physics', pathology: 'A_knowledge', q: '安培力公式', a: 'F=BIL', mastered: false },
    { id: 'c-math', subject: 'math', pathology: 'A_knowledge', q: '导数切线斜率', a: "f'(x0)", mastered: false },
    { id: 'c-cn-leak', subject: 'chinese', pathology: 'A_knowledge', q: '不应混入理数', a: '隔离', mastered: false },
    { id: 'c-res', subject: 'physics', pathology: 'A_knowledge', q: '储备题卡', a: '过滤', isReserve: true, mastered: false },
  ];
  const classicalPoints = [
    { id: 'cp1', passageId: 'p-liuguo', passageTitle: '《六国论》', term: '互', sentence: '盖失强援，不能独完。', meaning: '互相', day0Done: true, round: 1, totalRounds: 4, nextDue: NOW - DAY },
    { id: 'cp2', passageId: 'p-liuguo', passageTitle: '《六国论》', term: '率', sentence: '率赂秦耶？', meaning: '全都', day0Done: false, round: 0, totalRounds: 4, nextDue: NOW },
    { id: 'cp3', passageId: 'p-zouji', passageTitle: '《邹忌讽齐王纳谏》', term: '私', sentence: '私我也。', meaning: '偏爱', day0Done: true, round: 4, totalRounds: 4, nextDue: null }, // 已毕业，不应计入
  ];
  const oldPause = createPauseNote({ text: '她像一枚静静落地的银针。', source: '现代文精读' }, NOW - 8 * DAY);

  const out = partitionTrainingFlashcardQueues({
    cards,
    problems: [],
    classicalPoints,
    pauseNotes: [oldPause],
    now: NOW,
  });

  // 理数队列仅含物理 + 数学，绝无语文与储备题
  assert.deepEqual(out.scienceACards.map((c) => c.id), ['c-phy', 'c-math']);
  assert.equal(out.counts.scienceA, 2);
  assert.equal(out.counts.sciencePhysics, 1);
  assert.equal(out.counts.scienceMath, 1);

  // 语文队列按篇归组（排除已毕业 cp3），且彻底脱离现代文 7 天到期停顿句，绝无理数卡片
  assert.equal(out.chineseGroups.length, 1);
  assert.equal(out.chineseGroups[0].passageTitle, '《六国论》');
  assert.equal(out.chineseGroups[0].points.length, 2);
  assert.equal(out.dueModernNotes.length, 0);
  assert.equal(out.counts.chinese, 2);

  const trainSrc = read('src/views/train/index.js');
  assert.ok(trainSrc.includes("key: 'today_flash'") && trainSrc.includes("key: 'memory_4r'"));
  assert.ok(trainSrc.includes('buildFourRoundMemoryQueues'));
});

console.log('\n[3] 单点训练：自由勾选、换一批锁定已选题与 A4 2×3 打印修复');

await t('单点训练支持 lockedIds 换一批锁定 + filterSelectedActionItems 按勾选生成真实 A4 2×3 打印页', async () => {
  const pool = Array.from({ length: 10 }, (_, i) => ({
    id: `act-q-${i + 1}`,
    subject: 'physics',
    stem: `第 ${i + 1} 题：带电粒子以初速度 $v_0$ 垂直射入匀强磁场，求轨道半径。`,
    bookName: '物理名题',
    printedPage: 20 + i,
    qKey: String(i + 1),
    images: [{ src: `assets/bank/images/q${i + 1}.webp` }],
    fingerprint: {
      subject: 'physics',
      leadModel: '磁场圆周与动态圆',
      supportModels: ['磁场找圆心'],
      difficulty: 3,
    },
  }));

  // 锁定前 2 题，换一批必须保留这 2 题并补足其余 4 题
  const locked = ['act-q-1', 'act-q-2'];
  const batch = selectActionDrillBatch(pool, {
    subject: 'physics',
    actionName: '磁场找圆心',
    count: 6,
    lockedIds: locked,
    excludeIds: ['act-q-3', 'act-q-4'],
  });
  assert.equal(batch.items.length, 6);
  assert.deepEqual(batch.items.slice(0, 2).map((x) => x.meta.id), locked, '已勾选题目换一批必须锁定保留');
  assert.ok(!batch.items.some((x) => x.meta.id === 'act-q-3' || x.meta.id === 'act-q-4'), '未勾选的旧题应被替换');

  // 用户仅保留勾选其中 3 题打印
  const selectedOnly = filterSelectedActionItems(batch.items, new Set(['act-q-1', 'act-q-2', batch.items[2].meta.id]));
  assert.equal(selectedOnly.length, 3);

  const printHtml = buildActionSheet2x3PrintHtml(selectedOnly, { actionName: '磁场找圆心' });
  assert.ok(printHtml.includes('已选 3 题'), '打印标题应反映真实勾选数量');
  assert.ok(printHtml.includes('assets/bank/images/q1.webp'), '打印内容必须真实包含已选题配图');
  assert.ok(printHtml.includes('katex') || printHtml.includes('v_0'), '打印内容必须真实包含题干与公式');

  const standaloneDoc = buildStandalonePrintDocument(printHtml, { title: '测试独立打印页' });
  assert.ok(standaloneDoc.includes('<!doctype html>') && standaloneDoc.includes('window.print()'));

  const printCss = read('assets/css/print.css');
  assert.ok(printCss.includes('grid-template-rows: repeat(3, 80mm)'), 'A4 2×3 网格行高必须显式定高防止打印折叠/空白');
  assert.ok(printCss.includes('max-height: 260mm !important'), '@media print 应通过安全高度与 break-inside:auto 杜绝 Chrome 空白页');
});

console.log('\n[4] 文言文脏数据清洗、习题剥离、纯净原文置顶与动态线索提取');

await t('彻底剔除 <!-- 第156页 --> 与孤立页码，剥离文首/文末选择题与选项，纯净正文置顶第 1 段', async () => {
  const dirtyRaw = `
<!-- 第156页 -->
第 156 页
12. 下列对原文有关内容的概述，不正确的一项是（）（3分）
A. 曹玮守秦州时非常善于搞好关系。
B. 范翔守秦州时扩大了领土。
13. 把文中画横线的句子翻译成现代汉语。（8分）
（1）而秦阙食则以贵价籴之，自是秦州始困矣。（4分）

### 题组 5 阅读下面的文字，完成10~14题。（改编自经典模考题）

客说春申君曰：“汤以亳，武王以镐，皆不过百里，以有天下。今孙子 $^{①}$ ，天下贤人也，君籍之以百里势，臣窃以为不便。”春申君曰：“善。”于是使人谢孙子。

孙子为书谢曰：“夫劫弑死亡之主也，心之忧劳，形之困苦，必甚于疠矣。故疠虽怜王，可也。”

（节选自《战国策·楚策四》，有删改）

【注】①孙子：荀子。

10. 文中画波浪线的部分有三处需要断句。（）（3分）
11. 下列对文中加点的词语及相关内容的解说，正确的一项是（）（3分）
A. 谢，指辞退。
B. 怜，指可怜。

【参考译文】
有位门客游说春申君说……
`;

  const cleaned = cleanRawClassicalText(dirtyRaw);
  assert.equal(cleaned.includes('<!--'), false, 'HTML 注释必须彻底清除');
  assert.equal(cleaned.includes('第 156 页'), false, '孤立页码行必须清除');
  assert.equal(cleaned.includes('$^{①}$'), false, 'MinerU 上标公式噪音应清洗');

  const doc = parseClassicalStudyDocument(dirtyRaw, []);
  assert.equal(doc.paragraphs.length, 2, '纯净正文应只保留真正的 2 个文言自然段');
  assert.ok(doc.paragraphs[0].startsWith('客说春申君曰'), '第 1 段必须置顶显示真正文言原文，不含前面残留习题');
  assert.equal(doc.cleanProse.includes('12. 下列'), false, '纯净正文中严禁出现选择题干');
  assert.equal(doc.cleanProse.includes('A. 曹玮'), false, '纯净正文中严禁出现选项行');
  assert.equal(doc.cleanProse.includes('有位门客游说'), false, '纯净正文中严禁混入译文');
  assert.ok(doc.exercises.length >= 4, '剥离的习题应归集至随篇真题演练');
  assert.equal(doc.translations.length, 1, '译文应分离至 translations');
  assert.equal(doc.footnotes.length, 1, '【注】应分离至 footnotes');
  assert.ok(doc.sourceLine.includes('战国策'));
});

await t('非预设篇目右侧动态提取真实虚词/句式线索，彻底消除重复占位废话，并支持本段自注', async () => {
  const para = '吾妻之美我者，私我也。忌不自信，故复问其妾曰，况凡庶乎！';
  const clues = extractDynamicParagraphClues(para, [{ term: '私', meaning: '偏爱' }]);
  const joined = clues.map((c) => c.items.join(' ')).join(' ');
  assert.ok(joined.includes('私'), '应包含本段收录考点');
  assert.ok(joined.includes('故') || joined.includes('况'), '应动态提取本段真实出现的虚词枢纽');
  assert.ok(joined.includes('判断句') || joined.includes('反问') || joined.includes('否定前置'), '应识别本段真实句式特征');

  const viewSrc = read('src/views/read/study-room.js');
  assert.equal(viewSrc.includes('结合本段中心句提炼段意核心'), false, '严禁残留机械占位废话模板');
  assert.equal(viewSrc.includes('紧扣段内对比/递进脉络拆解'), false, '严禁残留机械占位废话模板');

  saveParaSelfNote('p-test', 0, '此处以家事喻国事');
  assert.equal(loadParaSelfNotes()['p-test#p0'], '此处以家事喻国事');
});

console.log(`\n通过 ${pass} 项断言\n`);
