/**
 * V1.5 第三棒：全站链路体检 + 业务逻辑漏洞深度排查 —— 自动化回归测试
 *
 * 覆盖 6 大类核心回归守卫：
 * 1. 录入闭环与全局计数统一（文言文保存返回值防崩溃、computeGlobalCounts 单一真源、顶栏高亮精准度）
 * 2. 状态机与队列流转（手动改 cardStatus ↔ reviews 同步、无快照回滚防残留、isDue/isFinished 拦截）
 * 3. 语文双引擎持久化（白区勾选项含空数组持久化、手动拆层/合并层自注索引平移、现代文 7 天还原复盘闭环）
 * 4. 同步并集与防回弹（merge.js 覆盖双轨/母题/语文扩展字段、db exportAll/importAll 兼容旧备份、原库/614 图红线）
 * 5. A4 单点训练打印边界（0/1/6/8 题跨页分页）与卡片打印含文言文 4 维度
 * 6. 全站死链清理、中文文案纯净度与 390px 窄屏/弹窗样式守卫
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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

const { saveClassicalPassage } = await import('../src/core/classical.js');
const { isDue, isFinished, startOfDay } = await import('../src/core/review.js');
const {
  syncReviewWithManualCardStatus,
  recordPureCalcCheckin,
  readPureCalcCheckins,
} = await import('../src/core/dual-track-review.js');
const { rollbackReviewCard, buildStepBackRecord } = await import('../src/core/review-undo.js');
const {
  REVIEW_STATE_FIELDS,
  mergeOneRecord,
  mergeModernEssays,
  mergePauseNotes,
  mergeKeyedMap,
  mergeCalcCheckins,
} = await import('../src/core/merge.js');
const {
  loadWhiteZoneSelections,
  saveWhiteZoneSelection,
  saveLayerAnalysis,
  loadLayerAnalyses,
  shiftLayerAnalysesOnSplit,
  shiftLayerAnalysesOnMerge,
  ensureDefaultModernEssay,
  loadPauseNotes,
  completeModernNoteReview,
  saveLayerCuts,
  loadLayerCuts,
} = await import('../src/core/chinese-study.js');
const {
  computeGlobalCounts,
  buildActionSheet2x3PrintHtml,
} = await import('../src/core/train-engine.js');
const { buildCardsPrintHtml } = await import('../src/core/print-engine.js');
const { resolveActiveSpace } = await import('../src/components/topbar.js');

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`  ✓ ${name}`);
  passed += 1;
}

console.log('[1] 录入闭环、全局计数单源与顶栏状态');

await test('saveClassicalPassage 直接返回 passage 对象，且极速录入弹窗不再误读 res.passage', async () => {
  const saved = await saveClassicalPassage({
    title: '过秦论节选',
    rawText: '及至始皇，奋六世之余烈，振长策而御宇内。',
    points: [
      { term: '振', category: 'shici', sentence: '振长策而御宇内', meaning: '举起、挥动' },
    ],
  });
  assert.ok(saved && saved.id && saved.title === '过秦论节选');
  assert.equal(saved.passage, undefined, 'saveClassicalPassage 返回的是 passage 本身而非包装对象');
  const modalSrc = read('src/components/quick-capture-modal.js');
  assert.ok(!modalSrc.includes('res.passage.title'), 'quick-capture-modal 不能访问不存在的 res.passage.title');
  assert.ok(!modalSrc.includes('res.points.length'), 'quick-capture-modal 不能访问不存在的 res.points.length');
});

await test('computeGlobalCounts 单一真源：准确剔除储备题/过期卡/已掌握/未入队项', () => {
  const now = Date.now();
  const yesterday = startOfDay(now) - 86400000;
  const tomorrow = startOfDay(now) + 2 * 86400000;

  const problems = [
    { id: 'p-due', subject: 'physics', isReserve: false },
    { id: 'p-grad', subject: 'physics', isReserve: false },
    { id: 'p-res', subject: 'physics', isReserve: true },
  ];
  const reviews = [
    { problemId: 'p-due', round: 0, totalRounds: 3, reviewTrack: 'retrieval_1_7_30', nextDue: yesterday, inReview: true, reviewStatus: 'active' },
    { problemId: 'p-grad', round: 1, totalRounds: 3, reviewTrack: 'retrieval_1_7_30', nextDue: yesterday, inReview: true, reviewStatus: 'graduated', mastered: true },
    { problemId: 'p-res', round: 0, totalRounds: 3, reviewTrack: 'retrieval_1_7_30', nextDue: yesterday, inReview: true, reviewStatus: 'active' },
  ];
  const cards = [
    { id: 'c-due', problemId: '', subject: 'math', q: '导数', a: '切线斜率', quickCapture: true, reviewTrack: 'memory_1_3_7_15', nextDue: yesterday, round: 0, totalRounds: 4, mastered: false },
    { id: 'c-future', problemId: '', subject: 'physics', q: '动能', a: 'mv2/2', quickCapture: true, reviewTrack: 'memory_1_3_7_15', nextDue: tomorrow, round: 1, totalRounds: 4, mastered: false },
    { id: 'c-sup', problemId: '', subject: 'physics', q: '旧卡', a: '已过期', quickCapture: true, nextDue: yesterday, superseded: true },
    { id: 'c-res', problemId: 'p-res', subject: 'physics', q: '储备卡', a: '不应计入', quickCapture: true, nextDue: yesterday },
  ];
  const classicalPoints = [
    { id: 'pt-d0', passageId: 'pas-1', term: '赂', day0Done: false, round: 0, totalRounds: 4, nextDue: yesterday },
    { id: 'pt-sp', passageId: 'pas-1', term: '弊', day0Done: true, round: 1, totalRounds: 4, nextDue: yesterday },
    { id: 'pt-out', passageId: 'pas-1', term: '退', day0Done: true, round: 0, totalRounds: 4, nextDue: yesterday, inReview: false, reviewStatus: 'not_enrolled' },
  ];
  const pauseNotes = [
    { id: 'pn-due', text: '反常句A', stage: 'collected', reviewDueAt: yesterday },
    { id: 'pn-done', text: '反常句B', stage: 'restored', reviewDueAt: yesterday },
  ];

  const counts = computeGlobalCounts({ problems, reviews, cards, classicalPoints, pauseNotes, now });
  assert.equal(counts.fgProblemCount, 2);
  assert.equal(counts.probDueCount, 1, '已毕业和储备题不得计入到期');
  assert.equal(counts.quickCardDueCount, 1, '仅未过期且非储备且到期的理数概念卡计入');
  assert.equal(counts.day0PointsDue, 1);
  assert.equal(counts.spacedClassicalDue, 1, '已撤出计划的文言考点不得计入');
  assert.equal(counts.dueModernCount, 0, '现代文已彻底脱离 7 天复习队列，历史 pauseNotes 静默忽略不计入');
  assert.equal(counts.fourRoundDue, 3, '1 错题 + 1 文言4轮 + 1 理数快卡（不含现代文 7 天复盘）');
  assert.equal(counts.trainBadgeCount, 4, '3 项 4/3 轮到期 + 1 当天待快刷');
  assert.equal(counts.cardsBadgeCount, 5, '2 张有效理数卡 + 3 条非储备文言考点');
});

await test('resolveActiveSpace 精准映射 5 项主导航，不把模型错题库和语文精读室误高亮为「认知自测本」', () => {
  assert.equal(resolveActiveSpace('#/'), 'home');
  assert.equal(resolveActiveSpace('#/train'), 'train');
  assert.equal(resolveActiveSpace('#/library/cards'), 'cards');
  assert.equal(resolveActiveSpace('#/library/bank?view=stats'), 'stats');
  assert.equal(resolveActiveSpace('#/library/bank'), 'bank');
  assert.equal(resolveActiveSpace('#/read/study'), '');
  assert.equal(resolveActiveSpace('#/library/problem/demo-1'), 'bank');
});

console.log('[2] 状态机同步、手动改状态与回滚闭环');

await test('手动改 cardStatus（攻克中 ↔ 已掌握）同步更新 reviews，且 isDue / isFinished 精准拦截', async () => {
  const pid = 'prob-status-sync-1';
  const now = Date.now();
  await db.put('problems', {
    id: pid,
    title: '状态同步测试题',
    subject: 'physics',
    mistakeCardExt: { cardStatus: 'active' },
  });
  await db.put('reviews', {
    problemId: pid,
    round: 1,
    totalRounds: 3,
    reviewTrack: 'retrieval_1_7_30',
    nextDue: startOfDay(now) - 86400000,
    inReview: true,
    reviewStatus: 'active',
    mastered: false,
  });

  // active -> mastered
  const gradRev = await syncReviewWithManualCardStatus(pid, 'mastered', { prevStatus: 'active', now });
  assert.equal(gradRev.reviewStatus, 'graduated');
  assert.equal(gradRev.mastered, true);
  assert.equal(gradRev.clearedReason, 'manual_mastered');
  assert.equal(isDue(gradRev, now), false, '已掌握清出池的题目不应再判定为到期');
  assert.equal(isFinished(gradRev), true, '已毕业题目应判定为已完成');

  // mastered -> active
  const backRev = await syncReviewWithManualCardStatus(pid, 'active', { prevStatus: 'mastered', now: now + 1000 });
  assert.equal(backRev.reviewStatus, 'active');
  assert.equal(backRev.mastered, false);
  assert.ok(!backRev.clearedReason);
  assert.ok(backRev.clearedFields && backRev.clearedFields.clearedReason > 0, 'clearedFields 应记录 clearedReason 防回弹时间戳');
  assert.equal(isDue(backRev, now + 86400000), true, '重新移回攻克中应排到第 1 天复习');
});

await test('无快照降级回滚 rollbackReviewCard 同步重置 clearedReason / mastered / consecutivePasses 并恢复错题卡状态', async () => {
  const pid = 'prob-rollback-fallback-1';
  const now = Date.now();
  await db.put('problems', {
    id: pid,
    title: '无快照回滚测试题',
    subject: 'physics',
    mistakeCardExt: { cardStatus: 'mastered', clearedReason: 'consecutive_2_independent_passes' },
  });
  await db.put('reviews', {
    problemId: pid,
    round: 2,
    totalRounds: 3,
    reviewTrack: 'retrieval_1_7_30',
    consecutivePasses: 2,
    reviewStatus: 'graduated',
    mastered: true,
    clearedReason: 'consecutive_2_independent_passes',
    inReview: true,
    nextDue: null,
    history: [
      { at: now - 10000, result: 'pass', round: 1 },
      { at: now - 5000, result: 'pass', round: 2 },
    ],
  });

  const stepBack = buildStepBackRecord(await db.get('reviews', pid), now);
  assert.equal(stepBack.round, 1);
  assert.equal(stepBack.consecutivePasses, 1);
  assert.equal(stepBack.mastered, false);
  assert.ok(!stepBack.clearedReason);
  assert.ok(stepBack.clearedFields && stepBack.clearedFields.clearedReason > 0);

  const res = await rollbackReviewCard('problem', pid, now);
  assert.equal(res.ok, true);
  assert.equal(res.mode, 'fallback');
  const afterRev = await db.get('reviews', pid);
  const afterProb = await db.get('problems', pid);
  assert.equal(afterRev.round, 1);
  assert.equal(afterRev.mastered, false);
  assert.equal(afterRev.reviewStatus, 'active');
  assert.equal(afterProb.mistakeCardExt.cardStatus, 'active', '回滚毕业题后原错题卡应自动恢复为攻克中');
});

console.log('[3] 语文双引擎持久化（白区筛考点 / 拆层自注平移 / 现代文 7 天还原复盘）');

await test('文言文白区筛考点勾选状态 100% 持久化（含显式全取消空数组 []）', () => {
  saveWhiteZoneSelection('pas-wz-1', ['赂', '弊']);
  assert.deepEqual(loadWhiteZoneSelections()['pas-wz-1'], ['赂', '弊']);
  saveWhiteZoneSelection('pas-wz-1', []);
  const reloaded = loadWhiteZoneSelections();
  assert.ok(Array.isArray(reloaded['pas-wz-1']) && reloaded['pas-wz-1'].length === 0, '显式取消全部勾选时必须保留空数组而非回退全选');
});

await test('文言文手动拆层 / 合并上层时，后续层的自定义结构分析索引同步平移不张冠李戴', () => {
  const pid = 'pas-shift-1';
  saveLayerAnalysis(pid, 0, { core: '第一层核心', method: '总起', role: '开篇' });
  saveLayerAnalysis(pid, 1, { core: '第二层核心', method: '例证', role: '主体' });
  saveLayerAnalysis(pid, 2, { core: '第三层核心', method: '收束', role: '点题' });

  // 在第 0 层拆层（原 3 层 -> 4 层）：原 #l1 -> #l2，原 #l2 -> #l3
  let map = shiftLayerAnalysesOnSplit(pid, 0, 3);
  assert.equal(map[`${pid}#l0`].core, '第一层核心');
  assert.equal(map[`${pid}#l1`], undefined, '新拆出的下半层初始为空自注');
  assert.equal(map[`${pid}#l2`].core, '第二层核心');
  assert.equal(map[`${pid}#l3`].core, '第三层核心');

  // 再把第 1 层合并回第 0 层（4 层 -> 3 层）：原 #l2 -> #l1，原 #l3 -> #l2
  map = shiftLayerAnalysesOnMerge(pid, 1, 4);
  assert.equal(map[`${pid}#l0`].core, '第一层核心');
  assert.equal(map[`${pid}#l1`].core, '第二层核心');
  assert.equal(map[`${pid}#l2`].core, '第三层核心');
  assert.equal(loadLayerAnalyses()[`${pid}#l3`], undefined);
});

await test('现代文精读库默认零记录（不再自动灌入示范篇目）；历史 pauseNotes 兼容接口仍可安全读取/完成', () => {
  localStorage.clear();
  const essays = ensureDefaultModernEssay();
  assert.equal(essays.length, 0, '生产运行时现代文精读库默认零记录，不得自动灌入示范篇目');
  assert.equal(loadPauseNotes().length, 0, '现代文精读库不得向 7 天 pauseNotes 队列推送条目');

  // 静默兼容历史残留 pauseNotes 数据：仍可安全调用 completeModernNoteReview 不报错
  localStorage.setItem(
    'bojian_chinese_pause_notes_v1',
    JSON.stringify([{ id: 'legacy-pn-1', text: '旧版残留句', stage: 'collected', reviewDueAt: Date.now() - 86400000 }])
  );
  const updated = completeModernNoteReview('legacy-pn-1', {
    plainRewrite: '自己写一遍平话',
    loss: '体会原句质感',
  });
  assert.equal(updated.stage, 'restored');
  assert.ok(updated.restoredAt > 0);
  const afterReload = loadPauseNotes().find((n) => n.id === 'legacy-pn-1');
  assert.equal(afterReload.stage, 'restored');
});

await test('语文精读室静态防回归：已入队快刷走自由抽背不跳轮、现代文划句仅局部更新选区条', () => {
  const srSrc = read('src/views/read/study-room.js');
  const csSrc = read('src/core/chinese-study.js');
  assert.ok(srSrc.includes('openBlindModal(pts, { practiceOnly: true })'), '已入队篇目点当天快刷必须走 practiceOnly 自由抽背');
  assert.ok(srSrc.includes('const selBarHost = h(') && srSrc.includes('renderSelActionBar()'), '现代文划句不能整页重绘清空正在编辑的批注表单');
  assert.ok(csSrc.includes('export function saveWhiteZoneSelection('), '白区筛考点持久化引擎保留完整');
});

console.log('[4] 同步并集与防回弹（merge.js + db.exportAll/importAll）及红线核验');

await test('REVIEW_STATE_FIELDS 完整覆盖双轨复习防回弹字段，mergeOneRecord 深度合并 mistakeCardExt', () => {
  for (const f of ['reviewTrack', 'consecutivePasses', 'clearedReason', 'mastered']) {
    assert.ok(REVIEW_STATE_FIELDS.includes(f), `REVIEW_STATE_FIELDS 缺少 ${f}`);
  }
  const local = {
    id: 'p-merge-1',
    updatedAt: 2000,
    mistakeCardExt: {
      isClassicMaster: true,
      leadModel: '传送带模型',
      masterAnatomy: {
        translations: [{ id: 'tr-1', phrase: '光滑', meaning: '无摩擦力' }],
        slices: [{ id: 'sl-1', stage: '加速段', desc: '共速前匀加速' }],
        solutions: [],
      },
      pitfallExamples: [{ id: 'pf-1', title: '附例1', attachedAt: 1500 }],
    },
  };
  const remote = {
    id: 'p-merge-1',
    updatedAt: 2500,
    mistakeCardExt: {
      leadModel: '传送带模型',
      cardStatus: 'active',
      pitfallExamples: [{ id: 'pf-2', title: '附例2', attachedAt: 2400 }],
    },
  };
  const merged = mergeOneRecord(local, remote);
  assert.equal(merged.mistakeCardExt.isClassicMaster, true, '远端未带母题星标字段时应保留本地星标');
  assert.equal(merged.mistakeCardExt.masterAnatomy.translations.length, 1, '母题条件翻译不因远端缺省而丢失');
  assert.equal(merged.mistakeCardExt.masterAnatomy.slices.length, 1, '母题过程切片不因远端缺省而丢失');
  assert.equal(merged.mistakeCardExt.pitfallExamples.length, 2, '踩坑附例按 id 并集保留');

  // 若远端较新版本显式取消母题星标（false），应尊重最新意图不回弹
  const unstarred = mergeOneRecord(local, {
    id: 'p-merge-1',
    updatedAt: 3000,
    mistakeCardExt: { isClassicMaster: false, leadModel: '传送带模型' },
  });
  assert.equal(unstarred.mistakeCardExt.isClassicMaster, false, '显式取消母题星标不得被旧端回弹');
});

await test('merge.js 新增纯函数并集归并 modernEssays / pauseNotes / keyedMap / calcCheckins', () => {
  const mEssays = mergeModernEssays(
    [{ id: 'me-1', title: '旧版', updatedAt: 1000, annotations: [{ id: 'a1', quote: '句一', createdAt: 1000 }] }],
    [{ id: 'me-1', title: '新版', updatedAt: 2000, annotations: [{ id: 'a2', quote: '句二', createdAt: 1500 }] }]
  );
  assert.equal(mEssays.length, 1);
  assert.equal(mEssays[0].title, '新版');
  assert.equal(mEssays[0].annotations.length, 2, '两端批注并集保留');

  const mNotes = mergePauseNotes(
    [{ id: 'pn-1', text: '句A', stage: 'collected', updatedAt: 1000 }],
    [{ id: 'pn-1', text: '句A', stage: 'restored', restoredAt: 2000, updatedAt: 2000 }]
  );
  assert.equal(mNotes[0].stage, 'restored');

  const mMap = mergeKeyedMap({ a: ['1'], b: ['2'] }, { b: ['2-new'], c: ['3'] });
  assert.deepEqual(Object.keys(mMap).sort(), ['a', 'b', 'c']);

  const mCalc = mergeCalcCheckins(
    [{ id: 'ck-1', at: 1000, minutes: 10 }],
    [{ id: 'ck-1', at: 1000, minutes: 10 }, { id: 'ck-2', at: 2000, minutes: 10 }]
  );
  assert.equal(mCalc.length, 2);
});

await test('db.exportAll / db.importAll 完整备份还原 V1.5 扩展字段且对旧备份空值零报错', async () => {
  saveLayerCuts('pas-exp-1', ['段一', '段二']);
  saveLayerAnalysis('pas-exp-1', 0, { core: '导出测试', method: '递进', role: '总起' });
  saveWhiteZoneSelection('pas-exp-1', ['奋', '振']);
  recordPureCalcCheckin({ subject: 'physics', minutes: 10, draftClean: true });

  const dump = await db.exportAll();
  assert.ok(Array.isArray(dump.modernEssays));
  assert.ok(Array.isArray(dump.pauseNotes));
  assert.ok(dump.classicalLayerCuts['pas-exp-1']);
  assert.ok(dump.classicalLayerAnalyses['pas-exp-1#l0']);
  assert.deepEqual(dump.classicalWhiteZoneSelections['pas-exp-1'], ['奋', '振']);
  assert.ok(Array.isArray(dump.calcCheckins) && dump.calcCheckins.length >= 1);

  // 清空 localStorage 后导入 dump -> 全量还原
  localStorage.clear();
  await db.importAll(dump);
  assert.deepEqual(loadLayerCuts()['pas-exp-1'], ['段一', '段二']);
  assert.equal(loadLayerAnalyses()['pas-exp-1#l0'].core, '导出测试');
  assert.deepEqual(loadWhiteZoneSelections()['pas-exp-1'], ['奋', '振']);
  assert.ok(readPureCalcCheckins().length >= 1);

  // 导入缺失全部 V1.5 新字段的旧版备份 -> 零报错且不清空现有本地扩展数据
  await db.importAll({ version: 1, stores: { problems: [], cards: [], reviews: [] } });
  assert.deepEqual(loadWhiteZoneSelections()['pas-exp-1'], ['奋', '振'], '旧版空值备份不得抹除本地语文数据');
});

await test('红线核验：full_md_books.json SHA256 零改动且 614 张 MinerU 原图完好', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'));
  const sha = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');

  let webpCount = 0;
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.toLowerCase().endsWith('.webp')) webpCount += 1;
    }
  }
  walk(path.join(ROOT, 'assets'));
  assert.equal(webpCount, 614, `原图数量应严格等于 614，当前为 ${webpCount}`);
});

console.log('[5] A4 单点训练打印边界（0/1/6/8 题）与卡片打印文言维度');

await test('buildActionSheet2x3PrintHtml 在 0 题、1 题、6 题与 8 题跨页边界均输出合法排版', () => {
  const mkItem = (n) => ({ id: `it-${n}`, text: `第 ${n} 题受力分析`, source: '真题模拟', images: [] });

  const h0 = buildActionSheet2x3PrintHtml([], { actionName: '受力分析' });
  assert.ok(h0.includes('pr-2x3-empty-notice'), '0 题应输出清晰空态提示');

  const h1 = buildActionSheet2x3PrintHtml([mkItem(1)], { actionName: '受力分析' });
  assert.equal((h1.match(/class="a4-sheet a4-2x3-sheet"/g) || []).length, 1);
  assert.equal((h1.match(/class="pr-2x3-cell(?:\s|")/g) || []).length, 6, '1 题补齐 2×3 六宫格不塌陷');
  assert.ok(h1.includes('>01<'));

  const h6 = buildActionSheet2x3PrintHtml([1, 2, 3, 4, 5, 6].map(mkItem), { actionName: '受力分析' });
  assert.equal((h6.match(/class="a4-sheet a4-2x3-sheet"/g) || []).length, 1);
  assert.ok(h6.includes('>06<'));

  const h8 = buildActionSheet2x3PrintHtml([1, 2, 3, 4, 5, 6, 7, 8].map(mkItem), { actionName: '受力分析' });
  assert.equal((h8.match(/class="a4-sheet a4-2x3-sheet"/g) || []).length, 2, '8 题应自动拆为 2 张 A4 纸，不截断第 7~8 题');
  assert.ok(h8.includes('>07<') && h8.includes('>08<'));
  assert.ok(h8.includes('第 1/2 页') && h8.includes('第 2/2 页'));
});

await test('buildCardsPrintHtml 包含文言文 4 维度且品牌已统一为「思彦自学」', () => {
  const html = buildCardsPrintHtml(
    [
      { id: 'c1', category: '核心实词', q: '「赂」— 弊在赂秦', a: '贿赂、割地讨好', topic: '文言文' },
      { id: 'c2', category: '方法要点', q: '整体法适用条件', a: '加速度相同', topic: '力学' },
    ],
    { mode: 'study' }
  );
  assert.ok(html.includes('核心实词'), '打印卡片必须保留文言文核心实词分组');
  assert.ok(html.includes('「赂」— 弊在赂秦'));
  assert.ok(html.includes('思彦自学'));
  assert.ok(!html.includes('剥茧物理'));
});

console.log('[6] 死链清理、中文文案纯净度与 390px 移动端样式守卫');

await test('活跃视图与组件零旧品牌/英文状态/开发变量文案泄露，死链已修复', () => {
  const checkedFiles = [
    'src/components/settings-drawer.js',
    'src/core/print-engine.js',
    'src/core/offline-export.js',
    'src/views/library/index.js',
    'src/views/library/detail.js',
    'src/views/library/retest.js',
    'src/views/library/cards.js',
    'src/views/train/index.js',
    'src/views/read/index.js',
    'src/views/upload.js',
  ];
  for (const rel of checkedFiles) {
    const src = read(rel);
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.ok(!codeOnly.includes('剥茧物理'), `${rel} 不应残留「剥茧物理」`);
    assert.ok(!codeOnly.includes('语文精读室 V1'), `${rel} 不应残留「语文精读室 V1」`);
    assert.ok(!/\(fullDone/.test(codeOnly), `${rel} 不应向用户暴露 fullDone 变量名`);
    assert.ok(!/（drilledActions）/.test(codeOnly), `${rel} 不应向用户暴露 drilledActions 变量名`);
    assert.ok(!/['"`][^'"`]*\bDay\s*(?:1|7|15|30)\b[^'"`]*['"`]/.test(codeOnly), `${rel} 不应残留英文 Day N 界面文案`);
  }

  assert.ok(!read('src/engines/shared/mistake-remedy.js').includes('#/library/kb'), 'mistake-remedy 应改为 #/library/bank?openKb=1');
  assert.ok(read('src/engines/shared/split-layout.js').includes('#/library/problem/'), '精析页顶栏应提供返回错题四格解析入口');
  const trainSrc = read('src/views/train/index.js');
  assert.ok(trainSrc.includes('#/read/study?id='), '文言出处链接应精准定位到对应篇目');
  // 现代文反常识/妙句已彻底剥离当天快刷与全部复习队列：训练台不得再残留现代文还原入口
  assert.equal(trainSrc.includes('#/read/study?layer=modern'), false, '当天快刷不得再提供现代文还原入口');
});

await test('390px 窄屏与打印样式守卫：盲测弹窗有底卡、吸底栏/FAB/Snackbar 避让底导、2x3 跨页断页', () => {
  const cnCss = read('assets/css/chinese-study.css');
  assert.ok(cnCss.includes('.cn-blind-modal {') || cnCss.includes('.cn-blind-modal-card,\n.cn-blind-modal'), 'cn-blind-modal 必须有完整弹窗样式');
  assert.ok(cnCss.includes('grid-template-columns: minmax(0, 58fr) minmax(0, 42fr)'), 'cn-mod-grid 须用 minmax(0, fr) 防止 16px 横向溢出');

  const layoutCss = read('assets/css/layout.css');
  assert.ok(layoutCss.includes('bottom: calc(76px + env(safe-area-inset-bottom, 0px))'), 'FAB 在移动端必须避让底部导航栏');
  assert.ok(layoutCss.includes('bottom: calc(74px + env(safe-area-inset-bottom, 0px))'), 'Snackbar 在移动端必须避让底部导航栏');

  const trainCss = read('assets/css/train.css');
  assert.ok(trainCss.includes('.tr-page { padding-bottom: 110px; }'), '训练页移动端底部留白防止吸底打印栏遮挡');

  const printCss = read('assets/css/print.css');
  assert.ok(printCss.includes('.a4-2x3-sheet + .a4-2x3-sheet'), 'A4 2x3 跨页必须具备显式分页规则');
});

await test('待拍板收口项 1A/2A/4A：3 个孤岛文件已清除、精读室返回首页、设置抽屉直达已熟记词卡归档', () => {
  for (const orphan of ['src/views/library/bank.js', 'src/views/library/workbench.js', 'src/views/read/passage.js']) {
    assert.equal(fs.existsSync(path.join(ROOT, orphan)), false, `废弃孤岛文件 ${orphan} 应已清除`);
  }
  const srSrc = read('src/views/read/study-room.js');
  assert.ok(srSrc.includes("href: '#/', className: 'cn-ed-back'") && srSrc.includes("'返回首页'"), '语文精读室返回按钮应直返首页 #/');
  const drawerSrc = read('src/components/settings-drawer.js');
  assert.ok(drawerSrc.includes('#/library/cards?filter=mastered'), '设置抽屉已掌握词卡归档应带 ?filter=mastered');
  const cardsSrc = read('src/views/library/cards.js');
  assert.ok(cardsSrc.includes("initFilter === 'mastered'") && cardsSrc.includes('only-mastered-cb'), '认知自测本应支持 ?filter=mastered 与仅已熟记筛选');
});

console.log(`通过 ${passed} 项断言`);
