/**
 * Task 4 验收测试：平铺「类似题与组卷」、14 天冷却期三级优先、换一批锁定已勾项、
 * 踩坑附例防裂变、A4 专项练习卷打印（卷尾附解析 / 去标签裸卷 / 打印后标 fullDone）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installIdbShim } from './helpers/idb-shim.mjs';

installIdbShim();

const _ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (_ls.has(k) ? _ls.get(k) : null),
  setItem: (k, v) => _ls.set(k, String(v)),
  removeItem: (k) => _ls.delete(k),
  clear: () => _ls.clear(),
};

const { db } = await import('../src/core/db.js');
const { DAY_MS } = await import('../src/core/bank-usage.js');
const { saveQuickMistakeCard } = await import('../src/core/quick-capture.js');
const {
  SIMILAR_MODE_SAME,
  SIMILAR_MODE_VARIANT,
  routeSimilarCandidates,
  attachPitfallExampleToProblem,
  buildSpecialSheetPrintHtml,
  commitPrintedSpecialSheet,
} = await import('../src/core/similar-builder.js');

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

const NOW = new Date(2026, 11, 13, 12, 0, 0).getTime();

function mkCand(id, { leadModel = '传送带模型', difficulty = 3, matchPct = 82, bookName = '经典名题', printedPage = 88, qKey = '4', stem = '倾斜传送带以恒速运转，物块轻放其上。', stemImages = [] } = {}) {
  return {
    matchPct,
    isReserve: true,
    paper: {
      id,
      title: `例题 ${id}`,
      bookName,
      printedPage,
      qKey,
      stem,
      analysis: `先比较 $a$ 与 $g\\sin\\theta$，再分段列式。`,
      stemImages,
      analysisImages: [],
      fingerprint: {
        leadModel,
        supportModels: ['传送带接口'],
        difficulty,
        skeleton: '先判共速临界，再比摩擦力方向',
      },
    },
  };
}

const SOURCE = { id: 'src-0', leadModel: '传送带模型', difficulty: 3 };

console.log('\n[1] 精准靶向路由（同频同类 / 略高换皮变式）');

await t('同频同类：硬门槛 leadModel 必中 + matchPct ≥ 75%', async () => {
  const cands = [
    mkCand('ok1', { leadModel: '传送带模型', matchPct: 88 }),
    mkCand('ok2', { leadModel: '传送带模型', matchPct: 75 }),
    mkCand('low', { leadModel: '传送带模型', matchPct: 74 }),
    mkCand('diff-model', { leadModel: '板块相对滑动', matchPct: 92 }),
  ];
  const res = routeSimilarCandidates(SOURCE, cands, { mode: SIMILAR_MODE_SAME, count: 5, now: NOW });
  assert.deepEqual(res.items.map((x) => x.id), ['ok1', 'ok2']);
});

await t('略高换皮变式：硬门槛 leadModel 必中 + 星级 ≥ 原题 + matchPct 55%~74%', async () => {
  const cands = [
    mkCand('v1', { leadModel: '传送带模型', difficulty: 4, matchPct: 70 }),
    mkCand('v2', { leadModel: '传送带模型', difficulty: 3, matchPct: 55 }),
    mkCand('too-easy', { leadModel: '传送带模型', difficulty: 2, matchPct: 68 }),
    mkCand('too-high-pct', { leadModel: '传送带模型', difficulty: 4, matchPct: 75 }),
    mkCand('too-low-pct', { leadModel: '传送带模型', difficulty: 4, matchPct: 54 }),
    mkCand('wrong-lead', { leadModel: '弹簧与振动', difficulty: 4, matchPct: 66 }),
  ];
  const res = routeSimilarCandidates(SOURCE, cands, { mode: SIMILAR_MODE_VARIANT, count: 5, now: NOW });
  assert.deepEqual(res.items.map((x) => x.id), ['v1', 'v2']);
});

console.log('\n[2] 14 天冷却期三级优先复用 & 换一批锁定已勾项');

await t('过滤原题 / 已有题 / fullDone / 14天冷却期内；纯新题排在已过冷却期「曾练局部」之前', async () => {
  const cands = [
    mkCand('src-0', { matchPct: 99 }), // 原题自身
    mkCand('in-bank', { matchPct: 95 }), // 已在活性错题库
    mkCand('done-1', { matchPct: 94 }), // fullDone=true
    mkCand('cool-blocked', { matchPct: 93 }), // 距上次局部练习仅 5 天（冷却期内禁推）
    mkCand('cool-passed', { matchPct: 91 }), // 距上次局部练习 15 天（已过冷却期，tier 2）
    mkCand('fresh-1', { matchPct: 80 }), // 100% 纯新题（tier 1，虽分略低但必须排在 tier 2 前）
  ];
  const usagePool = {
    'done-1': { fullDone: true, drilledActions: [], lastDrilledAt: 0, lastUsedAt: NOW - DAY_MS },
    'cool-blocked': { fullDone: false, drilledActions: ['传送带接口'], lastDrilledAt: NOW - 5 * DAY_MS, lastUsedAt: NOW - 5 * DAY_MS },
    'cool-passed': { fullDone: false, drilledActions: ['传送带接口'], lastDrilledAt: NOW - 15 * DAY_MS, lastUsedAt: NOW - 15 * DAY_MS },
  };
  const res = routeSimilarCandidates(SOURCE, cands, {
    mode: SIMILAR_MODE_SAME,
    usagePool,
    existingProblemIds: ['in-bank'],
    count: 5,
    now: NOW,
  });
  assert.deepEqual(res.items.map((x) => x.id), ['fresh-1', 'cool-passed']);
  assert.equal(res.items[0].drilledBefore, false);
  assert.equal(res.items[1].drilledBefore, true, '已过 14 天冷却期复出题应标出 drilledBefore（曾练局部）');
  assert.equal(res.stats.filteredCooldown, 1);
  assert.equal(res.stats.filteredFullDone, 1);
});

await t('换一批锁定保留已手动勾选的题目（不丢已勾项），仅替换未勾选题', async () => {
  const cands = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'].map((id, i) => mkCand(id, { matchPct: 90 - i }));
  // 第一批 3 题：q1, q2, q3；用户勾选了 q2
  const b1 = routeSimilarCandidates(SOURCE, cands, { mode: SIMILAR_MODE_SAME, count: 3, now: NOW });
  assert.deepEqual(b1.items.map((x) => x.id), ['q1', 'q2', 'q3']);

  // 换一批：lockedIds=['q2'], seenIds=['q1','q3'] → q2 必须保留在最前，补入 q4, q5
  const b2 = routeSimilarCandidates(SOURCE, cands, {
    mode: SIMILAR_MODE_SAME,
    count: 3,
    lockedIds: ['q2'],
    seenIds: ['q1', 'q3'],
    now: NOW,
  });
  assert.equal(b2.items.length, 3);
  assert.equal(b2.items[0].id, 'q2', '已手动勾选的 q2 必须锁定保留');
  assert.equal(b2.items[0].locked, true);
  assert.deepEqual(b2.items.slice(1).map((x) => x.id), ['q4', 'q5'], '未勾选项应替换为新题');
});

console.log('\n[3] 踩坑附例防裂变 & A4 专项练习卷打印');

await t('变式做错「挂为原题踩坑附例」：不新增活性错题，原主卡退回 Day 1 且挂上紧凑附例', async () => {
  const mainProb = await saveQuickMistakeCard({
    subject: 'physics',
    title: '传送带主卡',
    stem: '水平传送带问题原题。',
    leadModel: '传送带模型',
    wrongChain: '忘判共速',
    rightChain: '先求共速位移',
  });
  const countBefore = (await db.getAll('problems')).length;

  const variant = mkCand('var-88', { leadModel: '传送带模型', difficulty: 4, matchPct: 68 });
  const attached = await attachPitfallExampleToProblem(mainProb.id, variant, { note: '倾角变化导致下滑加速突变', now: NOW });

  const countAfter = (await db.getAll('problems')).length;
  assert.equal(countAfter, countBefore, '挂为踩坑附例绝不得新增活性错题（防错题库裂变）');
  assert.equal(attached.problem.mistakeCardExt.pitfallExamples.length, 1);
  assert.equal(attached.problem.mistakeCardExt.pitfallExamples[0].id, 'var-88');
  assert.equal(attached.review.round, 0, '挂接踩坑附例后原主卡必须退回 Day 1');
});

await t('A4 专项练习卷：卷尾另起一页附解析 + 去标签裸卷剥离书名星级 + 打印后标 fullDone', async () => {
  const items = [
    mkCand('pr-1', { bookName: '高考物理精解', printedPage: 102, qKey: '7', stemImages: [{ src: 'assets/bank/images/demo.webp' }] }),
    mkCand('pr-2', { bookName: '高考物理精解', printedPage: 105, qKey: '9', stem: '<table><tr><td>t/s</td><td>1</td></tr></table>' }),
  ];

  // 标准版（含卷尾分页解析）
  const htmlStd = buildSpecialSheetPrintHtml(items, {
    sourceLead: '传送带模型',
    appendAnalysisPage: true,
    naked: false,
  });
  assert.ok(htmlStd.includes('a4-sheet'), '应使用 A4 排版容器');
  assert.ok(htmlStd.includes('pr-page-break'), '默认应包含卷尾另起一页解析');
  assert.ok(htmlStd.includes('pr-blank is-dotted'), '应包含 5mm 点阵作答留白');
  assert.ok(htmlStd.includes('assets/bank/images/demo.webp'), '应包含题干原图');
  assert.ok(htmlStd.includes('<table'), '安全 HTML 表格应正确渲染而非转义');

  // 去标签裸卷模式（不附解析页）
  const htmlNaked = buildSpecialSheetPrintHtml(items, {
    sourceLead: '传送带模型',
    appendAnalysisPage: false,
    naked: true,
  });
  assert.equal(htmlNaked.includes('pr-page-break'), false, '关闭附解析页时不输出分页解析');
  assert.equal(htmlNaked.includes('高考物理精解'), false, '去标签裸卷严禁泄露书名');
  assert.equal(htmlNaked.includes('P102'), false, '去标签裸卷严禁泄露页码');
  assert.equal(htmlNaked.includes('传送带模型'), false, '去标签裸卷严禁泄露主角模型');

  // 打印后标为 fullDone=true
  const nextPool = commitPrintedSpecialSheet(['pr-1', 'pr-2'], { markFullDone: true, pool: {}, now: NOW });
  assert.equal(nextPool['pr-1'].fullDone, true);
  assert.equal(nextPool['pr-2'].fullDone, true);
});

await t('静态核对：detail.js 已废除旧弹窗，落地平铺细横线清单与底部 A4 组卷栏', async () => {
  const src = fs.readFileSync(new URL('../src/views/library/detail.js', import.meta.url), 'utf8');
  assert.equal(src.includes('openLadderPracticeModal'), false, 'detail.js 不得再调用旧版弹窗 openLadderPracticeModal');
  assert.ok(src.includes('detail-similar-tab'), '应具备平铺 Tab 2 容器');
  assert.ok(src.includes('sim-flat-list'), '应具备细横线平铺列表');
  assert.ok(src.includes('sim-builder-bar'), '应具备底部悬浮 A4 组卷栏');
});

console.log(`\n通过 ${pass} 项断言\n`);
