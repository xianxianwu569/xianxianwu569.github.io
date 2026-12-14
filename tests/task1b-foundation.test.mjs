/**
 * Task 1B 核心地基 —— 单元测试
 * 覆盖：外置只读分类映射叠加、主角模型防误判、跨视图 4 通道统一病灶总账（3 次预警）、
 *       bankUsagePool 双状态与 14 天冷却、merge.js 纯并集同步、极速录入三向分流、顶栏 3 空间与 390px 样式。
 * 运行：node --test tests/task1b-foundation.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const { db } = await import('../src/core/db.js');
await db.init();

const {
  applyTaxonomyOverlay,
  inferTopicDomainFromDictionary,
  clearReserveCache,
  loadReservePool,
} = await import('../src/core/reserve-bank.js');

const {
  aggregateUnifiedLedger,
  resolveProblemLeadModel,
  DEFAULT_EXPOSURE_THRESHOLD,
} = await import('../src/core/weakness-stats.js');

const {
  COOLDOWN_MS,
  DAY_MS,
  recordPartialDrillInPool,
  markFullDoneInPool,
  getReuseEligibility,
  rankByReusePriority,
  readBankUsagePool,
  writeBankUsagePool,
  readActionLogs,
} = await import('../src/core/bank-usage.js');

const { mergeBankUsagePool, mergeActionLogs, mergeOneRecord, stampAnswerReset, withClearedFields } = await import('../src/core/merge.js');

const {
  saveQuickConceptCard,
  saveQuickActionMistake,
  saveQuickMistakeCard,
} = await import('../src/core/quick-capture.js');

const { TOPBAR_SPACES, resolveActiveSpace } = await import('../src/components/topbar.js');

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

console.log('\n[1] 外置只读映射层（bank_taxonomy_overlay）与防误判');
await t('applyTaxonomyOverlay 只覆盖白名单字段并补齐 topicDomain，且不共享数组引用', async () => {
  const items = [
    {
      id: 'phy-001',
      bookId: 'phy_book',
      qKey: '001',
      subject: 'physics',
      skeletonMissing: true,
      fingerprint: { leadModel: '旧标签', supportModels: [], tools: [], knowledgePoints: [], difficulty: 3, skeleton: '' },
    },
    {
      id: 'phy-002',
      bookId: 'phy_book',
      qKey: '002',
      subject: 'physics',
      fingerprint: { leadModel: '传送带', supportModels: [], difficulty: 3 },
    },
  ];
  const patchSupports = ['磁场找圆心', '临界条件'];
  applyTaxonomyOverlay(items, {
    'phy_book::001': {
      topicDomain: '带电粒子与场',
      leadModel: '带电粒子在磁场圆周',
      supportModels: patchSupports,
      difficulty: 4,
      skeleton: '粒子垂直进入匀强磁场做匀速圆周运动',
      illegalField: 'should_not_copy',
    },
  });
  assert.equal(items[0].topicDomain, '带电粒子与场');
  assert.equal(items[0].fingerprint.leadModel, '带电粒子在磁场圆周');
  assert.deepEqual(items[0].fingerprint.supportModels, ['磁场找圆心', '临界条件']);
  assert.equal(items[0].fingerprint.difficulty, 4);
  assert.equal(items[0].skeletonMissing, false);
  assert.equal(items[0].fingerprint.illegalField, undefined);
  // 数组不共享引用
  items[0].fingerprint.supportModels.push('mutated');
  assert.equal(patchSupports.length, 2);
  // 未命中覆盖层时也能从封闭词典反推 topicDomain
  assert.equal(items[1].topicDomain, '力学对象与连接体');
  assert.equal(inferTopicDomainFromDictionary('math', '导数切线与公切线'), '导数与不等式');
});

await t('loadReservePool 注入 taxonomyOverlay 只进内存，绝不写回 bookPackages', async () => {
  const fakeBook = {
    id: 'bk_overlay_test',
    subject: 'physics',
    bookName: '测试物理书',
    pages: [{ printedPage: 1, questions: ['1'], bodyText: '1 质量为 m 的物块在斜面上滑行' }],
    questionMeta: {
      '1': { id: 'q_ov_1', title: '斜面测试', fingerprint: { subject: 'physics', leadModel: '斜面滑块', difficulty: 3 } },
    },
  };
  await db.put('bookPackages', fakeBook);
  clearReserveCache();
  const pool = await loadReservePool({
    fetchStatic: false,
    taxonomyOverlay: { 'bk_overlay_test::1': { difficulty: 4, supportModels: ['受力分析'] } },
  });
  const hit = pool.find((x) => x.id === 'q_ov_1');
  assert.equal(hit.fingerprint.difficulty, 4);
  assert.deepEqual(hit.fingerprint.supportModels, ['受力分析']);
  const stored = await db.get('bookPackages', 'bk_overlay_test');
  assert.equal(stored.questionMeta['1'].fingerprint.difficulty, 3, 'bookPackages 不得被覆盖层写回');
});

await t('resolveProblemLeadModel 正确识别「斜面滑块」，不再误判为「板块相对滑动」', async () => {
  const rec = {
    id: 'slope_1',
    subject: 'physics',
    title: '光滑斜面滑块受恒力上滑问题',
    data: { meta: { subject: 'physics', title: '光滑斜面滑块受恒力上滑问题', modules: [] } },
  };
  assert.equal(resolveProblemLeadModel(rec), '斜面滑块');
});

console.log('\n[2] 统一病灶总账（跨主卡 / 配角 / A 病闪卡 / C 病动作 4 通道）');
await t('同一模型在主卡(1) + 配角(1) + A病闪卡(1) 跨视图累计 3 次触发二次暴露预警', async () => {
  assert.equal(DEFAULT_EXPOSURE_THRESHOLD, 3);
  const ledger = aggregateUnifiedLedger({
    problems: [
      {
        id: 'm1',
        isReserve: false,
        mistakeCardExt: { cardStatus: 'active', pathology: 'B_retrieval', leadModel: '磁场找圆心', supportModels: [] },
        data: { meta: { subject: 'physics', modules: ['磁场找圆心'] } },
      },
      {
        id: 'm2',
        isReserve: false,
        mistakeCardExt: { cardStatus: 'active', pathology: 'P2_process', leadModel: '带电粒子在复合场运动', supportModels: ['磁场找圆心'] },
        data: { meta: { subject: 'physics', modules: ['带电粒子在复合场运动'] } },
      },
      // 储备题必须跳过
      {
        id: 'res1',
        isReserve: true,
        mistakeCardExt: { cardStatus: 'active', pathology: 'B_retrieval', leadModel: '磁场找圆心', supportModels: [] },
        data: { meta: { subject: 'physics' } },
      },
    ],
    cards: [
      { id: 'c1', isReserve: false, pathology: 'A_knowledge', quickCapture: true, leadModel: '磁场找圆心', mastered: false },
      { id: 'c_res', isReserve: true, pathology: 'A_knowledge', quickCapture: true, leadModel: '磁场找圆心', mastered: false },
    ],
    actionLogs: [
      { id: 'a1', action: '受力分析', model: '受力分析', pathology: 'C_execution', count: 2 },
      // 禁词必须被过滤
      { id: 'a_bad', action: '粗心大意', model: '粗心', pathology: 'C_execution', count: 5 },
    ],
    threshold: 3,
  });

  const entry = ledger.byTag.get('磁场找圆心');
  assert.ok(entry);
  assert.equal(entry.totalCount, 3);
  assert.deepEqual(entry.channels, { lead: 1, support: 1, flashcard: 1, action: 0 });
  assert.equal(entry.triggered, true);
  assert.ok(ledger.secondaryWarnings.some((w) => w.key === '磁场找圆心'));
  assert.equal(ledger.summary.skippedReserve, 1);
  assert.equal(ledger.byTag.has('粗心'), false);
  assert.equal(ledger.byTag.has('粗心大意'), false);

  // 切换到阈值 2 后，累计 2 次的「受力分析」也应触发预警
  const ledger2 = aggregateUnifiedLedger({
    actionLogs: [{ id: 'a1', action: '受力分析', model: '受力分析', pathology: 'C_execution', count: 2 }],
    threshold: 2,
  });
  assert.equal(ledger2.byTag.get('受力分析').triggered, true);
});

console.log('\n[3] 双状态复用池（bankUsagePool）与 merge.js 纯并集同步');
await t('局部动作练习绝不将 fullDone 设为 true，且严格执行 14 天冷却与三级优先', async () => {
  const t0 = 1_700_000_000_000;
  let pool = {};
  pool = recordPartialDrillInPool(pool, 'q_partial', '磁场找圆心', t0);
  assert.equal(pool.q_partial.fullDone, false, '局部动作特训绝不能写 fullDone=true');
  assert.deepEqual(pool.q_partial.drilledActions, ['磁场找圆心']);

  pool = markFullDoneInPool(pool, 'q_done', t0);
  assert.equal(pool.q_done.fullDone, true);

  // 冷却期内（第 5 天）：q_partial 禁推
  assert.equal(getReuseEligibility('q_fresh', pool, t0 + 5 * DAY_MS).tier, 1);
  assert.equal(getReuseEligibility('q_partial', pool, t0 + 5 * DAY_MS).eligible, false);
  assert.equal(getReuseEligibility('q_partial', pool, t0 + 5 * DAY_MS).reason, 'in_cooldown');
  assert.equal(getReuseEligibility('q_done', pool, t0 + 5 * DAY_MS).eligible, false);

  // 满 14 天冷却期后：q_partial 复出为 tier 2，排在 tier 1 纯新题之后
  const after14 = t0 + COOLDOWN_MS + 1000;
  assert.equal(getReuseEligibility('q_partial', pool, after14).eligible, true);
  assert.equal(getReuseEligibility('q_partial', pool, after14).tier, 2);

  const ranked = rankByReusePriority(
    [{ id: 'q_done' }, { id: 'q_partial' }, { id: 'q_fresh' }],
    pool,
    after14
  );
  assert.deepEqual(ranked.map((x) => x.id), ['q_fresh', 'q_partial']);
});

await t('mergeBankUsagePool 按纯并集合并：fullDone 逻辑或、drilledActions 并集、时间戳取最大', async () => {
  const merged = mergeBankUsagePool(
    {
      b1: { fullDone: false, drilledActions: ['磁场找圆心'], lastDrilledAt: 1000, lastUsedAt: 1000 },
      b2: { fullDone: true, drilledActions: ['受力分析'], lastDrilledAt: 500, lastUsedAt: 2000 },
    },
    {
      b1: { fullDone: false, drilledActions: ['临界条件', '磁场找圆心'], lastDrilledAt: 3000, lastUsedAt: 3000 },
      b2: { fullDone: false, drilledActions: [], lastDrilledAt: 100, lastUsedAt: 100 },
      b3: { fullDone: false, drilledActions: ['blind_60s'], lastDrilledAt: 4000, lastUsedAt: 4000 },
    }
  );
  assert.equal(merged.b1.fullDone, false);
  assert.deepEqual(merged.b1.drilledActions.sort(), ['临界条件', '磁场找圆心'].sort());
  assert.equal(merged.b1.lastDrilledAt, 3000);
  assert.equal(merged.b2.fullDone, true, '一端 fullDone=true 不得被另一端 false 覆盖');
  assert.equal(merged.b3.lastDrilledAt, 4000);

  const logsMerged = mergeActionLogs(
    [{ id: 'l1', action: '受力分析', updatedAt: 100 }],
    [{ id: 'l2', action: '关联速度', updatedAt: 200 }]
  );
  assert.equal(logsMerged.length, 2);
});

await t('merge.js 原有 clearedFields 与 answerResetAt 防回弹红线完好', async () => {
  const local = stampAnswerReset(withClearedFields({ problemId: 'p1', mistakes: [], updatedAt: 500 }, ['mistakes'], 500), 500);
  const remote = { problemId: 'p1', mistakes: [{ label: '旧错因' }], updatedAt: 200 };
  const res = mergeOneRecord(local, remote, 'problemId');
  assert.deepEqual(res.mistakes, [], '云端旧错因不得回弹');
});

await t('db.exportAll 与 db.importAll 同步 bankUsagePool 与 actionLogs（纯并集不丢本地）', async () => {
  writeBankUsagePool({ local_q: { fullDone: false, drilledActions: ['正交分解'], lastDrilledAt: 100, lastUsedAt: 100 } }, { silent: true });
  const dump = await db.exportAll();
  assert.ok(dump.bankUsagePool.local_q);

  await db.importAll({
    stores: {},
    bankUsagePool: {
      local_q: { fullDone: false, drilledActions: ['关联速度'], lastDrilledAt: 500, lastUsedAt: 500 },
      remote_q: { fullDone: true, drilledActions: [], lastDrilledAt: 0, lastUsedAt: 800 },
    },
    actionLogs: [{ id: 'remote_act_1', action: '图像斜率', model: '图像斜率', pathology: 'C_execution', count: 1, createdAt: 10, updatedAt: 10 }],
  }, { silent: true });

  const afterPool = readBankUsagePool();
  assert.deepEqual(afterPool.local_q.drilledActions.sort(), ['关联速度', '正交分解'].sort());
  assert.equal(afterPool.remote_q.fullDone, true);
  assert.ok(readActionLogs().some((l) => l.id === 'remote_act_1'));
});

console.log('\n[4] 全局极速录入三向分流');
await t('A 病概念闪卡：0 AI 仅写 cards 不增 problems，采用原生复习字段', async () => {
  const beforeProbs = (await db.getAll('problems')).length;
  const card = await saveQuickConceptCard({
    subject: 'physics',
    model: '传送带',
    question: '传送带共速瞬间的摩擦力如何突变？',
    answer: '滑动摩擦力突变为静摩擦力或零，需重新判定 mgsinθ 与 μmgcosθ 大小',
  });
  assert.equal((await db.getAll('problems')).length, beforeProbs, 'A 病闪卡不得新增错题记录');
  assert.equal(card.pathology, 'A_knowledge');
  assert.equal(card.isReserve, false);
  assert.equal(card.totalRounds, 4);
  assert.equal(card.nextReviewAt, undefined, '禁止写入历史废弃别名');
  assert.equal(card.reviewRound, undefined, '禁止写入历史废弃别名');
});

await t('C 病动作计次：拒绝“粗心/马虎”，合法动作直接进总账', async () => {
  assert.throws(() => saveQuickActionMistake({ action: '粗心算错' }), /禁用/);
  const entry = saveQuickActionMistake({ subject: 'physics', action: '磁场找圆心', pathology: 'C_execution' });
  assert.equal(entry.action, '磁场找圆心');
  assert.equal(entry.pathology, 'C_execution');
});

await t('B 病错题建档：写入前景 problems + mistakeCardExt + 原生复习队列', async () => {
  const rec = await saveQuickMistakeCard({
    subject: 'physics',
    title: '匀速传送带子弹打木块',
    stem: '木块放在足够长匀速传送带上，子弹水平射入木块未穿出…',
    leadModel: '碰撞',
    supportModels: ['传送带', '相对运动'],
    pathology: 'B_retrieval',
    difficulty: 4,
    wrongChain: '看到子弹打木块就习惯性列动量守恒',
    rightChain: '传送带持续施外力，先判外力不为零，改用相对运动与动量定理',
    triggerSignals: ['匀速传送带', '子弹射入'],
  });
  assert.equal(rec.isReserve, false);
  assert.equal(rec.mistakeCardExt.leadModel, '碰撞');
  assert.deepEqual(rec.mistakeCardExt.supportModels, ['传送带', '相对运动']);
  assert.equal(rec.mistakeCardExt.cardStatus, 'active');
  const rev = await db.get('reviews', rec.id);
  assert.ok(rev && rev.totalRounds === 4 && rev.isReserve === false);
});

console.log('\n[5] 顶栏 5 项导航与 390px 移动端底部五宫格悬浮导航');
await t('5 项路由配置与激活态解析正确，CSS 具备 64px 毛玻璃顶栏与移动端底部五宫格悬浮栏', async () => {
  assert.deepEqual(TOPBAR_SPACES.map((s) => s.label), ['首页', '今日训练', '模型错题库', '认知自测本', '复盘统计']);
  assert.equal(resolveActiveSpace('#/'), 'home');
  assert.equal(resolveActiveSpace('#/train'), 'train');
  assert.equal(resolveActiveSpace('#/library/bank?subject=physics'), 'bank');
  assert.equal(resolveActiveSpace('#/library/cards'), 'cards');
  assert.equal(resolveActiveSpace('#/library/bank?view=stats'), 'stats');
  const css = fs.readFileSync('./assets/css/layout.css', 'utf8');
  const tokens = fs.readFileSync('./src/styles/tokens.css', 'utf8');
  assert.ok(tokens.includes('--topbar-h: 64px'), '顶栏高度应为 64px');
  assert.ok(css.includes('backdrop-filter: blur(12px)'), '顶栏需具备宣纸毛玻璃');
  assert.ok(css.includes('.mobile-bottom-nav'), '缺少移动端底部悬浮导航栏样式');
  assert.ok(css.includes('.quick-capture-btn'), '缺少极速录入按钮样式');
  assert.ok(css.includes('.qc-modal'), '缺少极速录入微弹窗样式');
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 12) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
