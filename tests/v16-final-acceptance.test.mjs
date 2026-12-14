/**
 * V1.6 终版定稿落地全量验收测试
 *
 * 覆盖：
 * [1] 五色编辑视觉系统、唯一 tokens.css、顶栏高对比角标、去重复入口与认知自测本去套娃/计数 100% 对齐
 * [2] 唯一智能录入台：4 学科切换、双来源、三选一引擎（含免 API JSON 回填解析）、A/B/C 四字卡与 ★1~★5 定轨
 * [3] 双轨科学复习状态机：相对间隔、1/7/30 裸题快辨 3 轮、第 3 轮做错降档回第 2 轮 +7 天、考前 15 天加速、★2~★3 vs ★4~★5 分道、4 轮/3 轮隔离
 * [4] 动作特训 4 子栏（审题转译 / 首步破题 / 单点连击 / 坑点狙击）与卡顿持久化
 * [5] 模型错题库、单题详情页四格决策卡 + 逐行遮罩接力揭晓 + 吸顶返回
 * [6] 语文精读室：同结构 6+1 归类、2~3 篇横向照骨对比表、三色联动点亮、抽骨透视流程图与双选项卡收敛
 * [7] 铁律红线：full_md_books.json SHA256、614 张原图、merge.js 防回弹与 roundEnteredAt
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// 简易 localStorage + IndexedDB(in-memory) 垫片
const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => lsStore.set(k, String(v)),
  removeItem: (k) => lsStore.delete(k),
  clear: () => lsStore.clear(),
  key: (i) => Array.from(lsStore.keys())[i] ?? null,
  get length() { return lsStore.size; },
};

const { DAY: DAY_MS, startOfDay } = await import('../src/core/review.js');
const { readActionLogs } = await import('../src/core/bank-usage.js');

const {
  STAR_REVIEW_LANES,
  getStarReviewLane,
  getEffectiveNextDue,
  stepRelativeMemoryTrack,
  stepV16RetrievalRound,
  commitV16RetrievalOutcome,
  commitRelativeMemoryCard,
} = await import('../src/core/dual-track-review.js');

const {
  buildCognitiveNotebookEntries,
  computeGlobalCounts,
  buildTodayFlashQueues,
  buildFourRoundMemoryQueues,
  buildRetrievalRoundQueues,
  setActionStuckState,
  loadActionStuckMap,
  buildActionSubtabCards,
  cleanStudyText,
  safeTruncateRichText,
  countEffectiveChars,
  locateClauseForCue,
  renderHighlightedStemHtml,
  MIN_ACTION_ANSWER_CHARS,
} = await import('../src/core/train-engine.js');

const {
  buildAiPreDiagPrompt,
  parseScienceDiagnosisJson,
} = await import('../src/core/quick-capture.js');

const {
  CLASSICAL_STRUCTURE_MODELS,
  DEMO_COMPARISON_PASSAGES,
  inferClassicalStructureModel,
  buildClassicalBoneProfile,
  buildBoneComparisonMatrix,
  classifyLayerSentencesTriColor,
  buildClassicalArgumentFlow,
  parseClassicalDiagnosisJson,
} = await import('../src/core/chinese-study.js');

const { REVIEW_STATE_FIELDS, mergeOneRecord } = await import('../src/core/merge.js');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const BASE_DAY = startOfDay(new Date('2026-12-14T09:00:00+08:00').getTime());

console.log('[1] 五色编辑视觉系统、唯一 tokens.css、顶栏高对比角标与认知自测本去套娃/计数对齐');

await test('全站仅保留唯一 src/styles/tokens.css 且包含全部五色编辑系统色值', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'src/styles/tokens.css')), true);
  assert.equal(fs.existsSync(path.join(ROOT, 'assets/css/tokens.css')), false, '重复的 assets/css/tokens.css 必须已清理');
  const tokens = read('src/styles/tokens.css');
  for (const hex of ['#F7F5F0', '#FCFBF9', '#EDF3EF', '#F1EFE9', '#1D4D3C', '#153A2D', '#EBF4EE', '#FBF3E0', '#B57C2A', '#9A5B13', '#E8F1FA', '#2B5B84', '#FDF0EE', '#C84B31']) {
    assert.ok(tokens.toUpperCase().includes(hex), `tokens.css 缺少定稿色值 ${hex}`);
  }
  const indexHtml = read('index.html');
  assert.ok(indexHtml.includes('src/styles/tokens.css'));
  assert.equal(indexHtml.includes('assets/css/tokens.css'), false);
});

await test('顶栏高对比浅琥珀角标、唯一「+ 录入」按钮、清理全站重复录入入口', () => {
  const topbar = read('src/components/topbar.js');
  const baseCss = read('assets/css/base.css');
  const layoutCss = read('assets/css/layout.css');
  const home = read('src/views/home.js');
  const modal = read('src/components/quick-capture-modal.js');
  const study = read('src/views/read/study-room.js');

  assert.ok(topbar.includes("'+'") && topbar.includes("'录入'") && topbar.includes('quick-capture-btn'), '顶栏唯一录入按钮应为 + 录入');
  assert.ok(baseCss.includes('#FBF3E0') && baseCss.includes('#9A5B13'), 'base.css 角标应采用高对比浅琥珀底 + 深琥珀字');
  assert.ok(layoutCss.includes('#FBF3E0') && layoutCss.includes('#9A5B13'), 'layout.css 激活胶囊角标应清晰可读');
  assert.equal(home.includes('home-intake-hub'), false, '首页不应再有重复录入中枢');
  assert.equal(home.includes('去标签盲测混排'), false, '物理卡片不应残留旧名去标签盲测混排');
  assert.ok(home.includes('原题与答案库') && home.includes('模型错题库') && home.includes('动作特训'));
  assert.equal(modal.includes('完整切题台'), false, '录入弹窗不得再保留完整切题台跳转');
  assert.equal(study.includes('+ 录入新篇'), false, '文言精读室不得有重复 + 录入新篇按钮');
  assert.equal(study.includes("'+ 录入新文'"), false, '现代文精读室不得有重复 + 录入新文按钮');
});

await test('认知自测本与模型错题库彻底去套娃 + 顶栏角标数与页内物理+数学+语文之和 100% 对齐（含同名文言实词不塌缩）', () => {
  const libIndex = read('src/views/library/index.js');
  const cardsView = read('src/views/library/cards.js');
  assert.equal(libIndex.includes('className: \'lib-tabs\''), false, '模型错题库与认知自测本已彻底清除旧二级 3-tab 套娃栏');
  assert.ok(cardsView.includes('buildCognitiveNotebookEntries'), '认知自测本必须复用唯一单源 buildCognitiveNotebookEntries');
  assert.equal(cardsView.includes('shiciByTerm'), false, '不得按 term 折叠导致页内计数与顶栏差 1');

  const cards = [
    { id: 'phy-1', subject: 'physics', q: '动能定理', a: 'W合=ΔEk', mastered: false },
    { id: 'phy-2', subject: 'physics', q: '动量守恒', a: 'F合=0', mastered: true },
    { id: 'math-1', subject: 'math', q: '放缩不等式', a: 'e^x>=x+1', mastered: false },
    { id: 'eng-1', subject: 'english', q: '英语筹备占位', a: 'skip', mastered: false },
    { id: 'res-1', subject: 'physics', q: '储备题卡', a: 'skip', isReserve: true, mastered: false },
  ];
  // 故意放 2 条同 term='率' 的文言考点（不同篇目），验证不再少算 1 条
  const classicalPoints = [
    { id: 'cp-1', passageId: 'p1', term: '率', meaning: '全都', sentence: '率赂秦耶', day0Done: true, inReview: true, round: 1 },
    { id: 'cp-2', passageId: 'p2', term: '率', meaning: '带领', sentence: '率师伐楚', day0Done: true, inReview: true, round: 0 },
    { id: 'cp-res', passageId: 'p3', term: '故', meaning: '原因', isReserve: true },
  ];

  const entries = buildCognitiveNotebookEntries({ cards, classicalPoints });
  const counts = computeGlobalCounts({ problems: [], reviews: [], cards, classicalPoints, pauseNotes: [], now: BASE_DAY });

  assert.equal(entries.counts.physics, 2);
  assert.equal(entries.counts.math, 1);
  assert.equal(entries.counts.chinese, 2);
  assert.equal(entries.counts.total, 5);
  assert.equal(counts.cardsBadgeCount, entries.counts.physics + entries.counts.math + entries.counts.chinese);
  assert.equal(counts.cardsBadgeCount, 5, '顶栏认知自测本角标必须精确等于物理+数学+语文卡片之和');
});

console.log('[2] 唯一智能录入台：双来源、三选一引擎（免 API 回填）、A/B/C 四字卡与 ★1~★5 定轨');

await test('parseScienceDiagnosisJson 完整解析免 API 外部 AI 返回结果并归一 A/B/C 与 ★1~★5', () => {
  const prompt = buildAiPreDiagPrompt('physics', '斜面滑块与传送带耦合，忘记共速后转向');
  assert.ok(prompt.includes('结构拼装星级') && prompt.includes('difficulty'));
  assert.ok(prompt.includes('weakAction'));

  const rawJson = '```json\n' + JSON.stringify({
    category: 'B',
    pathology: 'B_retrieval',
    difficulty: 4,
    leadModel: '传送带动力学',
    supportModels: ['受力分析', '临界转向'],
    weakAction: '共速时刻 μ 与 tanθ 大小比较',
    wrongChain: '直接全程按匀加速套位移公式',
    rightChain: '先算共速时间再判断静摩擦力方向与大小',
    triggerSignals: ['匀速倾斜传送带', '恰好不滑出'],
    relaySteps: ['求共速时间', '判断静摩擦方向', '列位移方程'],
  }) + '\n```';

  const res = parseScienceDiagnosisJson(rawJson);
  assert.equal(res.ok, true);
  assert.equal(res.data.category, 'B');
  assert.equal(res.data.pathology, 'B_retrieval');
  assert.equal(res.data.difficulty, 4);
  assert.equal(res.data.leadModel, '传送带动力学');
  assert.deepEqual(res.data.supportModels, ['受力分析', '临界转向']);
  assert.equal(res.data.weakAction, '共速时刻 μ 与 tanθ 大小比较');
  assert.equal(res.data.triggerSignals.length, 2);
});

await test('智能录入台源码包含 4 学科切换、双来源、三选一引擎、A/B/C 四字卡与 ★1~★5 车道预览', () => {
  const modal = read('src/components/quick-capture-modal.js');
  for (const needle of [
    '拍照 / 传图 / 贴文字',
    '从已有文档选取',
    'AI 自动诊断',
    '免 API 助手',
    '跳过 AI，手动直录',
    'A · 概念公式',
    'B · 模型思路',
    'C · 动作失误',
    '结构拼装星级（定复习车道）',
    '展开详细归档项',
    'getBooksForSubjectTab',
    'getAllMdBooks',
    'listEntriesInRange',
  ]) {
    assert.ok(modal.includes(needle), `quick-capture-modal.js 缺少关键要素：${needle}`);
  }
});

console.log('[3] 双轨科学复习状态机：相对间隔 + 1/7/30 裸题快辨 + 第 3 轮降档回第 2 轮 + 考前 15 天加速 + 星级分道');

await test('4 轮记忆轨（1/3/7/15 天）严格按做题当天相对间隔推进，失败退回第 1 轮 +1 天', () => {
  const card = { id: 'c1', round: 0, totalRounds: 4, nextDue: BASE_DAY };
  // 拖延 5 天后才背过，下一轮必须从「今天（+5 天）」起算 +3 天，而不是从初始日算！
  const lateDay = BASE_DAY + 5 * DAY_MS;
  const r1 = stepRelativeMemoryTrack(card, 'pass', lateDay);
  assert.equal(r1.record.round, 1);
  assert.equal(r1.record.nextDue, lateDay + 3 * DAY_MS, '第 1 轮过关后应排期为 当天 + 3 天');

  const r2 = stepRelativeMemoryTrack(r1.record, 'pass', lateDay + 3 * DAY_MS);
  assert.equal(r2.record.round, 2);
  assert.equal(r2.record.nextDue, lateDay + 10 * DAY_MS, '第 2 轮过关后应排期为 当天 + 7 天');

  const r2Fail = stepRelativeMemoryTrack(r2.record, 'fail', lateDay + 10 * DAY_MS);
  assert.equal(r2Fail.resetToDay1, true);
  assert.equal(r2Fail.record.round, 0);
  assert.equal(r2Fail.record.nextDue, lateDay + 11 * DAY_MS, '记忆轨答错排期为 当天 + 1 天');

  const r3 = stepRelativeMemoryTrack(r2.record, 'pass', lateDay + 10 * DAY_MS);
  assert.equal(r3.record.round, 3);
  assert.equal(r3.record.nextDue, lateDay + 25 * DAY_MS, '第 3 轮过关后应排期为 当天 + 15 天');

  const r4 = stepRelativeMemoryTrack(r3.record, 'pass', lateDay + 25 * DAY_MS);
  assert.equal(r4.record.round, 4);
  assert.equal(r4.graduated, true);
  assert.equal(r4.record.mastered, true);
  assert.equal(r4.record.nextDue, null);
});

await test('裸题快辨 3 轮（1/7/30 天）★2~★3 中档快车道：过关逐轮推进、第 3 轮做错强制降档回第 2 轮 +7 天', () => {
  assert.equal(Object.keys(STAR_REVIEW_LANES).length, 5);
  assert.equal(getStarReviewLane(2).lane, 'fast_standard');
  assert.equal(getStarReviewLane(3).lane, 'fast_mid');
  assert.equal(getStarReviewLane(4).lane, 'deep_boss');
  assert.equal(getStarReviewLane(5).r2Mode, 'independent_redo');

  const rec0 = { problemId: 'p-b3', round: 0, totalRounds: 3, nextDue: BASE_DAY };

  // 第 1 轮卡壳 → 留第 1 轮，今天 + 2 天，暴露 +1
  const r1Fail = stepV16RetrievalRound(rec0, 'fail', { now: BASE_DAY, difficulty: 3 });
  assert.equal(r1Fail.nextRound, 0);
  assert.equal(r1Fail.record.nextDue, BASE_DAY + 2 * DAY_MS);
  assert.equal(r1Fail.exposureIncrement, 1);

  // 第 1 轮过关（延迟 3 天才做）→ 进第 2 轮，从当天起算 +7 天
  const day3 = BASE_DAY + 3 * DAY_MS;
  const r1Pass = stepV16RetrievalRound(r1Fail.record, 'pass', { now: day3, difficulty: 3 });
  assert.equal(r1Pass.nextRound, 1);
  assert.equal(r1Pass.record.nextDue, day3 + 7 * DAY_MS);

  // 第 2 轮做错 → 留第 2 轮，重计 当天 + 7 天
  const day10 = day3 + 7 * DAY_MS;
  const r2Fail = stepV16RetrievalRound(r1Pass.record, 'fail', { now: day10, difficulty: 3 });
  assert.equal(r2Fail.nextRound, 1);
  assert.equal(r2Fail.record.nextDue, day10 + 7 * DAY_MS);

  // 第 2 轮过关 → 进第 3 轮，正常 +30 天；开启考前加速则为 +15 天
  const day17 = day10 + 7 * DAY_MS;
  const r2PassNormal = stepV16RetrievalRound(r2Fail.record, 'pass', { now: day17, difficulty: 3, examSprint: false });
  assert.equal(r2PassNormal.nextRound, 2);
  assert.equal(r2PassNormal.record.nextDue, day17 + 30 * DAY_MS);
  assert.equal(r2PassNormal.record.roundEnteredAt, day17);

  // 实时切换考前加速开关：getEffectiveNextDue 立即把第 3 轮 30 天压缩为 15 天
  assert.equal(getEffectiveNextDue(r2PassNormal.record, { examSprint: false }), day17 + 30 * DAY_MS);
  assert.equal(getEffectiveNextDue(r2PassNormal.record, { examSprint: true }), day17 + 15 * DAY_MS);

  const r2PassSprint = stepV16RetrievalRound(r2Fail.record, 'pass', { now: day17, difficulty: 3, examSprint: true });
  assert.equal(r2PassSprint.record.nextDue, day17 + 15 * DAY_MS);

  // 【核心规则】第 3 轮做错/卡壳：绝不原地 +30 天，必须降档退回第 2 轮（round=1），重计 当天 + 7 天！
  const day47 = day17 + 30 * DAY_MS;
  const r3Fail = stepV16RetrievalRound(r2PassNormal.record, 'fail', { now: day47, difficulty: 3 });
  assert.equal(r3Fail.downgradedToRound2, true, '第 3 轮卡壳必须触发降档回第 2 轮');
  assert.equal(r3Fail.nextRound, 1, '降档后应回到第 2 轮（0-indexed round=1）');
  assert.equal(r3Fail.record.nextDue, day47 + 7 * DAY_MS, '降档后应重计 今天 + 7 天');
  assert.equal(r3Fail.autoCleared, false);

  // 降档回到第 2 轮后再次过关 → 重新进入第 3 轮（+30 天）→ 第 3 轮过关清出至已掌握
  const day54 = day47 + 7 * DAY_MS;
  const r2Again = stepV16RetrievalRound(r3Fail.record, 'pass', { now: day54, difficulty: 3 });
  assert.equal(r2Again.nextRound, 2);
  assert.equal(r2Again.record.nextDue, day54 + 30 * DAY_MS);

  const day84 = day54 + 30 * DAY_MS;
  const r3Pass = stepV16RetrievalRound(r2Again.record, 'pass', { now: day84, difficulty: 3 });
  assert.equal(r3Pass.autoCleared, true);
  assert.equal(r3Pass.record.mastered, true);
  assert.equal(r3Pass.record.nextDue, null);
  assert.equal(r3Pass.record.reviewStatus, 'graduated');
});

await test('★4~★5 压轴深耕道第 2 轮三结局（独立走通 / 思路对计算翻车记C类不打回 / 中途断了推动作特训）', async () => {
  localStorage.clear();
  const bossRec = { problemId: 'p-boss', round: 1, totalRounds: 3, nextDue: BASE_DAY };

  // 结局 ②：思路对了，计算/细节翻车 → 不打回逻辑原点，且 commitV16RetrievalOutcome 自动记 1 次 C 类失误统计
  const slip = stepV16RetrievalRound(bossRec, 'calc_slip', { now: BASE_DAY, difficulty: 5 });
  assert.equal(slip.recordCMistake, true);
  assert.equal(slip.nextRound, 2, '计算细节翻车不打回逻辑原点，允许进入第 3 轮');
  assert.equal(slip.record.nextDue, BASE_DAY + 30 * DAY_MS);

  const fakeStore = new Map([['reviews:p-boss', bossRec]]);
  const fakeDb = {
    get: async (store, id) => fakeStore.get(`${store}:${id}`) || null,
    put: async (store, rec) => fakeStore.set(`${store}:${rec.problemId || rec.id}`, rec),
  };
  await commitV16RetrievalOutcome('p-boss', 'calc_slip', {
    subject: 'physics',
    leadModel: '复合场压轴',
    difficulty: 5,
    now: BASE_DAY,
    dbRef: fakeDb,
  });
  const logs = readActionLogs();
  assert.equal(logs.length, 1, 'calc_slip 必须自动记 1 次至 C 类失误统计');
  assert.equal(logs[0].pathology, 'P4_calc');

  // 结局 ③：中途过程断了 → 留第 2 轮，重计 今天 + 7 天，标记 pushToActionDrill
  const broken = stepV16RetrievalRound(bossRec, 'process_broken', { now: BASE_DAY, difficulty: 5 });
  assert.equal(broken.nextRound, 1);
  assert.equal(broken.record.nextDue, BASE_DAY + 7 * DAY_MS);
  assert.equal(broken.pushToActionDrill, true);

  // 结局 ①：独立走通（开启考前加速）→ 进第 3 轮（今天 + 15 天）
  const ind = stepV16RetrievalRound(bossRec, 'pass_independent', { now: BASE_DAY, difficulty: 5, examSprint: true });
  assert.equal(ind.nextRound, 2);
  assert.equal(ind.record.nextDue, BASE_DAY + 15 * DAY_MS);
});

await test('当天快刷（含语文+理数）/ 4 轮记忆复习（物理|数学|语文严格隔离无全部混排）/ 裸题快辨 3 轮隔离', () => {
  const todayTs = BASE_DAY + 3600_000;
  const oldTs = BASE_DAY - 3 * DAY_MS;

  const flash = buildTodayFlashQueues({
    cards: [
      { id: 'c-new-p', subject: 'physics', pathology: 'A_knowledge', createdAt: todayTs, mastered: false },
      { id: 'c-old-p', subject: 'physics', pathology: 'A_knowledge', createdAt: oldTs, round: 1, todayChecked: true, mastered: false },
      { id: 'c-new-m', subject: 'math', pathology: 'A_knowledge', createdAt: todayTs, mastered: false },
    ],
    classicalPoints: [
      { id: 'cp-new', term: '暴', createdAt: todayTs, day0Done: false },
      { id: 'cp-old', term: '率', createdAt: oldTs, day0Done: true },
    ],
    pauseNotes: [
      { id: 'pn-new', text: '现代文妙句', createdAt: todayTs, stage: 'recorded' },
    ],
    now: todayTs,
  });
  assert.equal(flash.counts.physics, 1);
  assert.equal(flash.counts.math, 1);
  assert.equal(flash.counts.chinese, 1, '当天快刷语文只汇总今日新文言考点；旧 pauseNotes 7 天标记静默忽略');
  assert.equal(flash.counts.total, 3);
  assert.equal(flash.chinese.some((x) => x.kind === 'modern'), false, '旧 pauseNotes 不得伪装为今日现代文妙句进入任何训练队列');

  const mem = buildFourRoundMemoryQueues({
    cards: [
      { id: 'm-p', subject: 'physics', pathology: 'A_knowledge', nextDue: BASE_DAY, mastered: false },
      { id: 'm-m', subject: 'math', pathology: 'A_knowledge', nextDue: BASE_DAY, mastered: false },
      { id: 'm-eng', subject: 'english', pathology: 'A_knowledge', nextDue: BASE_DAY, mastered: false },
    ],
    classicalPoints: [
      { id: 'cp-due', term: '殆', passageTitle: '《六国论》', day0Done: true, inReview: true, round: 1, nextDue: BASE_DAY },
    ],
    now: BASE_DAY,
  });
  assert.equal('all' in mem, false, '4 轮记忆复习严格不设全部混排项');
  assert.equal(mem.physics.length, 1);
  assert.equal(mem.math.length, 1);
  assert.equal(mem.chinese.length, 1);

  const ret = buildRetrievalRoundQueues({
    problems: [
      { id: 'pb1', subject: 'physics', mistakeCardExt: { difficulty: 3, leadModel: '传送带' } },
      { id: 'pb2', subject: 'physics', mistakeCardExt: { difficulty: 5, leadModel: '电磁复合场' } },
      { id: 'pb3', subject: 'physics', mistakeCardExt: { difficulty: 4, leadModel: '带电粒子磁场' } },
    ],
    reviews: [
      { problemId: 'pb1', round: 0, nextDue: BASE_DAY },
      { problemId: 'pb2', round: 1, nextDue: BASE_DAY },
      { problemId: 'pb3', round: 2, nextDue: BASE_DAY + 20 * DAY_MS, roundEnteredAt: BASE_DAY - 10 * DAY_MS },
    ],
    subject: 'physics',
    examSprint: false,
    now: BASE_DAY,
  });
  assert.equal(ret.r1.length, 1);
  assert.equal(ret.r2.length, 1);
  assert.equal(ret.r3.length, 1);
  assert.equal(ret.r2[0].lane.lane, 'deep_boss');
});

console.log('[4] 动作特训 4 子栏与卡顿持久化 + 模型错题库/详情页四格卡');

await test('动作特训 0 API 抽取审题转译 / 首步破题 / 坑点狙击，并持久化卡顿状态', () => {
  localStorage.clear();
  const problems = [
    {
      id: 'act-1',
      subject: 'physics',
      stem: '一质量为 m 的物块以初速度滑上足够长的粗糙斜面，求最大位移。',
      mistakeCardExt: {
        leadModel: '板块与斜面',
        triggerSignals: ['足够长', '粗糙斜面'],
        wrongChain: '忘算重力沿斜面分力',
        rightChain: '先画受力图再按牛顿第二定律求加速度',
      },
    },
  ];
  const translateCards = buildActionSubtabCards({ problems, subject: 'physics', subTab: 'translate' });
  const firstStepCards = buildActionSubtabCards({ problems, subject: 'physics', subTab: 'first_step' });
  const sniperCards = buildActionSubtabCards({ problems, subject: 'physics', subTab: 'pitfall_sniper' });

  assert.ok(translateCards.length >= 1);
  assert.ok(translateCards[0].cue.includes('足够长'));
  assert.ok(firstStepCards.length >= 1);
  assert.ok(sniperCards.length >= 1);

  const firstId = translateCards[0].id;
  setActionStuckState(firstId, true, { elapsedMs: 4200 });
  assert.equal(loadActionStuckMap()[firstId].stuck, true);
  const onlyStuck = buildActionSubtabCards({ problems, subject: 'physics', subTab: 'translate', onlyStuck: true });
  assert.equal(onlyStuck.length, 1);
  assert.equal(onlyStuck[0].id, firstId);
  setActionStuckState(firstId, false);
  assert.equal(buildActionSubtabCards({ problems, subject: 'physics', subTab: 'translate', onlyStuck: true }).length, 0);
});

await test('详情页四格决策卡、红绿对照、逐行遮罩接力揭晓与模型库预警 CTA 齐全', () => {
  const detailSrc = read('src/views/library/detail.js');
  const bankSrc = read('src/views/library/model-bank.js');
  for (const s of [
    'sticky-return-bar',
    'sticky-back-btn',
    '去练该模型单点纸 →',
    '我当时想错了（惯性错路）',
    '正确触发路径（通用念头）',
    '逐行遮罩接力揭晓',
    '再放开一行线索 →',
    '✓ 我自己推通了 · 核对全解',
    '全部揭晓（已开',
    '进入盲测',
    '退出盲测',
    '点击揭晓本格',
    'fg-remask-btn',
    'fg-stem-source',
  ]) {
    assert.ok(detailSrc.includes(s), `detail.js 缺少 V1.6 关键元素：${s}`);
  }
  assert.ok(bankSrc.includes('一键生成 6 题专项动作包 →'));
  assert.ok(bankSrc.includes('触发词总表') && bankSrc.includes('原题与答案库'));
});

console.log('[5] 语文精读室：三大统一体裁归类、横向照骨对比表、无假涂色与宁缺毋滥结构图');

await test('文言文 5 大论证结构统一（total_parallel / refute_establish / contrast / story_to_reason / progressive）、照骨对比表与宁缺毋滥结构图', () => {
  assert.equal(CLASSICAL_STRUCTURE_MODELS.length, 5, '文言精读应统一为 5 大论证结构');
  assert.deepEqual(
    CLASSICAL_STRUCTURE_MODELS.map((m) => m.key),
    ['total_parallel', 'refute_establish', 'contrast', 'story_to_reason', 'progressive']
  );
  assert.ok(DEMO_COMPARISON_PASSAGES.length >= 2);

  const liuguo = DEMO_COMPARISON_PASSAGES.find((p) => p.title.includes('六国论'));
  const guoqin = DEMO_COMPARISON_PASSAGES.find((p) => p.title.includes('过秦论'));
  const m1 = inferClassicalStructureModel(liuguo);
  const m2 = inferClassicalStructureModel(guoqin);
  const mUnclassified = inferClassicalStructureModel({ title: '《种树郭橐驼传》', rawText: '借种树之道寓为官治民之理' });
  assert.equal(m1.key, 'refute_establish');
  assert.equal(m2.key, 'contrast');
  assert.equal(mUnclassified, null, '未显式定类篇目严禁靠正则乱猜或默认硬返回');

  const profile = buildClassicalBoneProfile(liuguo);
  assert.ok(profile.opening && profile.thesis && profile.middlePattern && profile.ending);

  const matrix = buildBoneComparisonMatrix([liuguo, guoqin]);
  assert.equal(matrix.profiles.length, 2);
  assert.equal(matrix.rows.length, 4);
  assert.deepEqual(
    matrix.rows.map((r) => r.label),
    ['1. 破题立靶', '2. 核心总论点', '3. 中段展开套路', '4. 结尾落脚点']
  );

  // 无真实标注时不靠正则乱涂色；有真实标注时准确还原三色
  const triPlain = classifyLayerSentencesTriColor('六国破灭，非兵不利，战不善，弊在赂秦。然则诸侯之地有限。');
  assert.ok(triPlain.every((s) => s.role === 'normal'));
  const triReal = classifyLayerSentencesTriColor('六国破灭，非兵不利，战不善，弊在赂秦。然则诸侯之地有限，暴秦之欲无厌。古人云：“以地事秦，犹抱薪救火。”', [
    { index: 0, role: 'thesis' },
    { index: 1, role: 'hinge' },
    { index: 2, role: 'evidence' },
  ]);
  assert.ok(triReal.some((s) => s.role === 'thesis'));
  assert.ok(triReal.some((s) => s.role === 'hinge'));
  assert.ok(triReal.some((s) => s.role === 'evidence'));

  // 无手填/AI 结构时诚实返回空态；有 V2.1 diagram 或手填分析时按真实数据生成结构图
  const emptyFlow = buildClassicalArgumentFlow({ id: 'empty-plain', title: '《未精读》', rawText: '六国破灭。' }, [{ text: '六国破灭。' }]);
  assert.equal(emptyFlow.hasStructure, false);
  assert.equal(emptyFlow.tree, null);

  const demoFlow = buildClassicalArgumentFlow(liuguo, [{ text: '六国破灭。' }]);
  assert.equal(demoFlow.hasDiagram, true, 'V2.1 示范《六国论》应自带完整卡片结构图 diagram');

  const realFlow = buildClassicalArgumentFlow(
    { id: 'manual-liuguo', title: '《六国论》手填', structureType: 'refute_establish', thesis: '弊在赂秦。' },
    [
      { text: '六国破灭，非兵不利，战不善，弊在赂秦。' },
      { text: '呜呼！为国者无使为积威之所劫哉！' },
    ],
    {
      'manual-liuguo#l0': { core: '弊在赂秦', role: '立论', method: '破立结合' },
      'manual-liuguo#l1': { core: '借古讽今', role: '收束', method: '反面假设' },
    }
  );
  assert.equal(realFlow.hasStructure, true);
  assert.equal(realFlow.nodes.length, 2);
});

console.log('[6] 铁律红线核验：full_md_books.json SHA256、614 原图与 merge.js 防回弹');

await test('full_md_books.json 零改动、614 张 MinerU 原图完好、merge.js 完整保护 roundEnteredAt', () => {
  const bankBuf = fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'));
  const sha = crypto.createHash('sha256').update(bankBuf).digest('hex').toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F', '严禁修改 full_md_books.json');

  const imgDir = path.join(ROOT, 'assets/bank/images');
  const webps = fs.readdirSync(imgDir).filter((f) => f.endsWith('.webp'));
  assert.equal(webps.length, 614, '严禁删改 614 张 MinerU 原图');

  assert.ok(REVIEW_STATE_FIELDS.includes('roundEnteredAt'), 'merge.js REVIEW_STATE_FIELDS 必须保护 roundEnteredAt');
  const localRev = { id: 'r1', round: 1, nextDue: BASE_DAY + 7 * DAY_MS, roundEnteredAt: BASE_DAY, reviewUpdatedAt: 5000 };
  const staleRemote = { id: 'r1', round: 2, nextDue: BASE_DAY + 30 * DAY_MS, roundEnteredAt: BASE_DAY - 10 * DAY_MS, reviewUpdatedAt: 2000 };
  const merged = mergeOneRecord(localRev, staleRemote);
  assert.equal(merged.round, 1, '本地较新降档回第 2 轮不得被旧远端第 3 轮覆盖回弹');
  assert.equal(merged.roundEnteredAt, BASE_DAY);
});

console.log('[7] 模块六：手机端（≤430px 窄屏）与平板响应式完整适配核验');

await test('导航与智能录入台：≤640px 吸底四宫格、摄像头直传、全宽弹窗、A/B/C 横条、★1~★5 换行与 ≥44px 热区', () => {
  const layoutCss = read('assets/css/layout.css');
  const modalSrc = read('src/components/quick-capture-modal.js');

  assert.ok(layoutCss.includes('overflow-x: clip'), '全局必须阻止横向滚动条且不破坏 sticky');
  assert.ok(layoutCss.includes('grid-template-columns: repeat(5, minmax(0, 1fr))'), '移动端底部导航必须升级为紧凑五宫格栏');
  assert.ok(layoutCss.includes('padding-bottom: calc(88px + env(safe-area-inset-bottom, 0px))'), '主内容区底部须留足安全区防遮挡');
  assert.ok(modalSrc.includes("capture: 'environment'") && modalSrc.includes('拍照直传'), '智能录入台须支持直接调起手机后置摄像头');
  assert.ok(layoutCss.includes('.qc-diag-card') && layoutCss.includes('min-height: 48px'), 'A/B/C 错因卡在窄屏须转为全宽等宽横条');
  assert.ok(layoutCss.includes('.qc-star-pill') && layoutCss.includes('min-height: 44px'), '★1~★5 胶囊及所有按钮高度须 ≥44px');
});

await test('今日训练 2×2 田字格 + 动作特训 4 子栏横滑胶囊 + 模型库顶部切换抽屉 + 详情页单列与整行遮罩点击', () => {
  const trainSrc = read('src/views/train/index.js');
  const trainCss = read('assets/css/train.css');
  const bankSrc = read('src/views/library/model-bank.js');
  const bankCss = read('assets/css/model-bank.css');
  const detailSrc = read('src/views/library/detail.js');

  assert.ok(trainCss.includes('@media (max-width: 430px)') && trainCss.includes('grid-template-columns: repeat(2, minmax(0, 1fr)) !important'), '窄屏顶部 4 张训练模式卡须排为 2×2 田字格');
  assert.ok(trainSrc.includes('tr-action-subtabs') && trainCss.includes('.tr-action-subtabs') && trainCss.includes('flex-wrap: nowrap') && trainCss.includes('overflow-x: auto'), '动作特训 4 子栏须为单行可横向滑动紧凑胶囊栏');
  assert.ok(bankSrc.includes('mb-mobile-tree-toggle') && bankSrc.includes('切换模型'), '模型错题库窄屏顶部须有「切换模型 ▾」折叠抽屉按钮');
  assert.ok(bankCss.includes('.mb-tree-panel.is-mobile-open') && bankCss.includes('display: none'), '窄屏左侧模型树默认收起为顶部折叠抽屉');
  assert.ok(bankCss.includes('.fg-grid-2x2') && bankCss.includes('grid-template-columns: 1fr !important'), '详情页四格决策卡窄屏须转为单列竖向流');
  assert.ok(detailSrc.includes('revealFromRow') && detailSrc.includes('点整行放开本行线索'), '逐行遮罩条须支持整行点击放开线索');
});

await test('语文精读单列分段流（文言/现代文）+ 同结构照骨对比表首列 position: sticky 吸左固定', () => {
  const studySrc = read('src/views/read/study-room.js');
  const cnCss = read('assets/css/chinese-study.css');

  assert.ok(studySrc.includes('cn-mod-inline-notes') && studySrc.includes('annsByPara'), '现代文窄屏须按自然段归属渲染「一段原文紧跟一段批注」');
  assert.ok(cnCss.includes('.cn-para-card') && cnCss.includes('.cn-mod-inline-notes') && cnCss.includes('.cn-mod-notes.has-inline-mobile'), '文言与现代文窄屏须切换为单列分段流并保留五色语义高亮');
  assert.ok(cnCss.includes('.cn-compare-scroll') && cnCss.includes('overflow-x: auto') && cnCss.includes('position: sticky;') && cnCss.includes('left: 0;'), '照骨对比横向表须支持左右平滑滚动且首列吸左固定');
});

console.log('[8] 真机验收 4 项定向修复：注释清洗、KaTeX 公式渲染、句内高亮、非空准入与文言双轨预览');

await test('全局文本清洗彻底剥离 <!--第90页--> / 孤立页码 / 截断残字，公式安全截断绝不切碎 $...$', () => {
  const dirty = '<!--第90页-->\n067 如图所示，质量为 $2m$ 的木块置于光滑的水平台面上，子弹初速度 $v_0 = \\frac{1}{2}gt$ 射入木块。情况';
  const cleaned = cleanStudyText(dirty, { stripQuestionIndex: true });
  assert.equal(cleaned.includes('<!--'), false, '必须彻底剥离 HTML 注释');
  assert.equal(cleaned.includes('第90页'), false, '必须彻底剥离页码注释');
  assert.equal(/情况$/.test(cleaned), false, '必须剥离末尾截断残字「情况」');
  assert.ok(cleaned.includes('$v_0 = \\frac{1}{2}gt$'), '必须完整保留数学公式');

  const trunc = safeTruncateRichText(dirty, 36);
  // 统计非转义 $ 个数必须为偶数，绝不在公式中间拦腰截断
  const dollarCount = (trunc.match(/(?<!\\)\$/g) || []).length;
  assert.equal(dollarCount % 2, 0, `截断结果不得出现未闭合 $: ${trunc}`);
});

await test('审题转译：原句内暖琥珀 <mark> 高亮完整短句 + KaTeX 渲染 + 杜绝 <!--第90页--> 污染标准转译', () => {
  const dirtyProb = {
    id: 'phy-067',
    subject: 'physics',
    stem: '<!--第90页-->\n067 如图所示，质量为 $2m$、长为 $l$ 的木块置于光滑的水平台面上，质量为 $m$ 的子弹以初速度 $v_{0}$ 水平向右射向木块，穿出速度为 $\\frac{v_{0}}{2}$。情况',
    fingerprint: {
      subject: 'physics',
      leadModel: '子弹打木块',
      triggerSignals: ['光滑'],
      skeleton: '<!--第90页-->',
      pitfalls: ['忽略动量守恒前提'],
    },
    analysis: '<!--第90页-->\n### 思路分析\n\n桌面光滑故子弹与木块系统水平方向动量守恒，由 $mv_0 = mv_1 + 2mv_2$ 求解。',
  };

  const located = locateClauseForCue(dirtyProb.stem, '光滑');
  assert.ok(located.highlightClause.includes('光滑的水平台面上'), `应定位完整短句而非孤立单字，实际：${located.highlightClause}`);
  assert.ok(located.highlightClause.length > 4, '高亮短句不应退化为单个词');

  const html = renderHighlightedStemHtml(located.stemText, located.highlightClause);
  assert.ok(html.includes('<mark class="tr-amber-mark"'), '原句内须用暖琥珀 <mark> 高亮目标短句');
  assert.equal(html.includes('<!--'), false, '渲染 HTML 不得含 HTML 注释');
  assert.equal(html.includes('$v_{0}$'), false, '渲染 HTML 不得残留原始 LaTeX 源码 $v_{0}$');

  const cards = buildActionSubtabCards({ problems: [], reservePool: [dirtyProb], subject: 'physics', subTab: 'translate' });
  const hit = cards.find((c) => c.id.includes('phy-067'));
  assert.ok(hit, '应产出该题审题转译卡');
  assert.equal(hit.standard.includes('<!--'), false, '标准转译严禁出现 <!--第90页-->');
  assert.ok(countEffectiveChars(hit.standard) >= MIN_ACTION_ANSWER_CHARS, '标准转译须为真实有效物理结论');
  assert.ok(hit.standard.includes('无摩擦力') || hit.standard.includes('动量守恒'), `标准转译应命中真实物理含义，实际：${hit.standard}`);

  const trainSrc = read('src/views/train/index.js');
  assert.ok(trainSrc.includes('renderHighlightedStemHtml('), '审题转译视图须调用句内高亮 + KaTeX 渲染');
  assert.ok(trainSrc.includes('safeTruncateRichText(meta.stem'), '单点连击须用公式安全截断 + renderRichText');
});

await test('首步破题与坑点狙击：严格过滤空白/纯注释/不足 6 有效字符的题目，仅放行真实非空答案', () => {
  const emptyJunk = {
    id: 'junk-empty',
    subject: 'physics',
    stem: '光滑水平面上一物块以初速度 $v_0$ 运动，求后续运动。',
    mistakeCardExt: {
      leadModel: '未归类模型',
      wrongChain: '<!--第90页-->',
      rightChain: '<!--第90页-->',
      relaySteps: ['太短'],
    },
  };
  const goodCard = {
    id: 'good-b1',
    subject: 'physics',
    stem: '倾角为 $\\theta$ 的倾斜传送带匀速向上运行，滑块由静止轻放上端。',
    mistakeCardExt: {
      leadModel: '传送带',
      wrongChain: '直接按全程滑动摩擦加速计算，忽略共速后静摩擦力方向判断',
      rightChain: '先求共速位移再比较 $\\mu$ 与 $\\tan\\theta$ 判断静摩擦力是否突变',
    },
  };

  const fsCards = buildActionSubtabCards({ problems: [emptyJunk, goodCard], reservePool: [], subject: 'physics', subTab: 'first_step' });
  assert.equal(fsCards.some((c) => c.id.includes('junk-empty')), false, '首步破题必须拦截纯注释/不足6字的垃圾题');
  const goodFs = fsCards.find((c) => c.id.includes('good-b1'));
  assert.ok(goodFs && countEffectiveChars(goodFs.firstMove) >= MIN_ACTION_ANSWER_CHARS);
  assert.equal(goodFs.firstMove.includes('<!--'), false);

  const psCards = buildActionSubtabCards({ problems: [emptyJunk, goodCard], reservePool: [], subject: 'physics', subTab: 'pitfall_sniper' });
  assert.equal(psCards.some((c) => c.id.includes('junk-empty')), false, '坑点狙击必须拦截纯注释/不足6字的垃圾题');
  const goodPs = psCards.find((c) => c.id.includes('good-b1'));
  assert.ok(goodPs && countEffectiveChars(goodPs.trap) >= MIN_ACTION_ANSWER_CHARS && countEffectiveChars(goodPs.counter) >= MIN_ACTION_ANSWER_CHARS);
});

await test('文言文录入台：论证母模默认「待 AI 自动判定」，AI/免 API 回填展示结构 + 核心考点双轨确认预览', () => {
  const modalSrc = read('src/components/quick-capture-modal.js');
  assert.ok(modalSrc.includes("let selectedStructureKey = ''"), '未诊断前不得写死默认选 M1_refute_build');
  assert.ok(modalSrc.includes('待 AI 自动判定（亦可手动选择）'), '下拉框首项须明确提示待 AI 自动判定');
  assert.ok(modalSrc.includes('qc-cl-structure-preview') && modalSrc.includes('qc-cl-points-preview'), '弹窗内须清晰呈现结构诊断与核心考点双轨预览');
  assert.ok(modalSrc.includes('qc-cl-add-point-btn') && modalSrc.includes('qc-point-del'), '核心考点清单须支持勾选增删');

  const rawJson = '```json\n' + JSON.stringify({
    title: '《六国论》',
    source: '苏洵',
    structureModel: 'M1_refute_build',
    thesis: '六国破灭，非兵不利，战不善，弊在赂秦。',
    thread: '破谬立论 → 赂秦力亏 → 不赂失援 → 借古讽今',
    points: [
      { term: '率', category: 'shici', sentence: '率赂秦耶？', meaning: '全都' },
      { term: '暴', category: 'shici', sentence: '暴霜露，斩荆棘', meaning: '冒着' },
    ],
  }) + '\n```';
  const parsed = parseClassicalDiagnosisJson(rawJson);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.structureModel, 'refute_establish', '旧版 M1_refute_build 应自动兼容归一到 5 大论证结构 refute_establish（破立结合）');
  assert.equal(parsed.data.title, '《六国论》');
  assert.equal(parsed.data.thesis.includes('弊在赂秦'), true);
  assert.equal(parsed.data.points.length, 2);
});

console.log(`\n通过 ${passed} 项 V1.6 终版验收断言`);
