/**
 * Task 3「今日训练台」双引擎 —— 单元测试
 * 覆盖：60 秒裸题零泄露剥离、跨章节盲测队列、同专题异法混排（25%~35% 目标 + 同专题异主角干扰）、
 *       明牌单点动作 6 题抽取（带图优先 + 难度门槛）、局部练习绝不写 fullDone=true、
 *       A4 2×3 无提示画图纸单页防跨页结构与 390px 样式。
 * 运行：node --test tests/task3-train-desk.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  BLIND_TIMER_SECONDS,
  MIX_TARGET_MIN_RATIO,
  MIX_TARGET_MAX_RATIO,
  formatCountdown,
  buildBlindCardPayload,
  buildCrossChapterBlindQueue,
  buildHeterogeneousMixBatch,
  selectActionDrillBatch,
  commitPartialDrillSession,
  buildActionSheet2x3PrintHtml,
} from '../src/core/train-engine.js';

let pass = 0;
function t(name, fn) {
  try {
    fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}

/** 构造一条储备题 */
const makeReserve = (id, { leadModel, supportModels = [], topicDomain = '', difficulty = 3, withImg = false, stem = '' } = {}) => ({
  id,
  bookId: 'phy_bk1',
  bookName: '秘密教辅书名不应泄露',
  qKey: id,
  printedPage: 128,
  subject: 'physics',
  title: `标题不应泄露_${leadModel}`,
  isReserve: true,
  topicDomain,
  stem: stem || `1. 已知某物体做运动，求临界速度（题 ${id}）。`,
  images: withImg ? [{ src: `assets/bank/images/${id}.webp`, w: 400, h: 300 }] : [],
  stemImages: withImg ? [{ src: `assets/bank/images/${id}.webp`, w: 400, h: 300 }] : [],
  analysisImages: [{ src: 'assets/bank/images/spoiler_analysis.webp', w: 400, h: 300 }],
  fingerprint: {
    subject: 'physics',
    topicDomain,
    leadModel,
    supportModels,
    subPattern: '第五章 章节名绝不能泄露',
    tools: ['动能定理'],
    pitfalls: ['错误惯性链'],
    triggerSignals: ['临界'],
    difficulty,
    skeleton: '去壳核心骨架',
  },
});

console.log('\n[1] 60 秒裸题盲测：物理剥离全部标签，严防上帝视角');
t('buildBlindCardPayload 彻底剥离书名、页码、章节、模型、双链与解析图', () => {
  const res = makeReserve('r1', { leadModel: '传送带', supportModels: ['相对运动'], topicDomain: '力学对象与连接体', withImg: true });
  const payload = buildBlindCardPayload(res);
  const serialized = JSON.stringify(payload);
  assert.equal(payload.id, 'r1');
  assert.ok(payload.stem.includes('已知某物体做运动'));
  assert.equal(payload.images.length, 1);
  // 严防任何剧透字段出现在裸题载荷中
  assert.equal(serialized.includes('秘密教辅书名'), false, '不得泄露书名');
  assert.equal(serialized.includes('第五章'), false, '不得泄露章节');
  assert.equal(serialized.includes('传送带'), false, '不得泄露主角模型');
  assert.equal(serialized.includes('相对运动'), false, '不得泄露配角接口');
  assert.equal(serialized.includes('spoiler_analysis'), false, '不得泄露解析图');
  assert.equal(payload.bookName, undefined);
  assert.equal(payload.leadModel, undefined);
  assert.equal(payload.printedPage, undefined);
  assert.equal(BLIND_TIMER_SECONDS, 60);
  assert.equal(formatCountdown(60), '01:00');
  assert.equal(formatCountdown(9), '00:09');
});

t('跨章节全裸盲测队列优先前台错题并剥离标题与模型标签', () => {
  const fg = [
    {
      id: 'fg1',
      subject: 'physics',
      title: '传送带绝密标题',
      isReserve: false,
      mistakeCardExt: { cardStatus: 'active', leadModel: '传送带', wrongChain: '错链', rightChain: '对链', triggerSignals: ['传送带'] },
      data: { meta: { id: 'fg1', subject: 'physics' }, problem: { sentences: [{ id: 'S1', text: '一质量为 m 的滑块放上传送带。' }] } },
    },
  ];
  const res = [makeReserve('r1', { leadModel: '斜面滑块', topicDomain: '力学对象与连接体' })];
  const queue = buildCrossChapterBlindQueue(fg, res, { limit: 6, rng: () => 0.2 });
  assert.equal(queue.length, 2);
  for (const item of queue) {
    assert.equal(item.blind.leadModel, undefined);
    assert.equal(JSON.stringify(item.blind).includes('绝密标题'), false);
  }
});

console.log('\n[2] 同专题「异法混排」（25%~35% 目标 + 65%~75% 同专题异主角干扰）');
t('严格锁定同 topicDomain，干扰题 leadModel 必与目标不同，且目标占比在 25%~35%', () => {
  const pool = [
    // 目标模型：传送带（4 题）
    makeReserve('t1', { leadModel: '传送带', topicDomain: '力学对象与连接体' }),
    makeReserve('t2', { leadModel: '传送带', topicDomain: '力学对象与连接体' }),
    makeReserve('t3', { leadModel: '传送带', topicDomain: '力学对象与连接体' }),
    makeReserve('t4', { leadModel: '传送带', topicDomain: '力学对象与连接体' }),
    // 同专题异法干扰：斜面滑块 / 板块相对滑动 / 绳杆滑轮连接体（8 题）
    makeReserve('d1', { leadModel: '斜面滑块', topicDomain: '力学对象与连接体' }),
    makeReserve('d2', { leadModel: '斜面滑块', topicDomain: '力学对象与连接体' }),
    makeReserve('d3', { leadModel: '板块相对滑动', topicDomain: '力学对象与连接体' }),
    makeReserve('d4', { leadModel: '板块相对滑动', topicDomain: '力学对象与连接体' }),
    makeReserve('d5', { leadModel: '绳杆滑轮连接体', topicDomain: '力学对象与连接体' }),
    makeReserve('d6', { leadModel: '绳杆滑轮连接体', topicDomain: '力学对象与连接体' }),
    makeReserve('d7', { leadModel: '斜面滑块', topicDomain: '力学对象与连接体' }),
    makeReserve('d8', { leadModel: '板块相对滑动', topicDomain: '力学对象与连接体' }),
    // 其他专题干扰（绝不能被抽入）
    makeReserve('other1', { leadModel: '带电粒子在磁场圆周', topicDomain: '带电粒子与场' }),
  ];

  const batch = buildHeterogeneousMixBatch(pool, {
    subject: 'physics',
    topicDomain: '力学对象与连接体',
    targetLeadModel: '传送带',
    count: 8,
    rng: () => 0.37,
  });

  assert.equal(batch.stats.total, 8);
  assert.ok(
    batch.stats.targetRatio >= MIX_TARGET_MIN_RATIO && batch.stats.targetRatio <= MIX_TARGET_MAX_RATIO,
    `目标占比 ${batch.stats.targetRatio} 应在 25%~35% 之间`
  );
  for (const entry of batch.items) {
    assert.equal(entry.meta.topicDomain, '力学对象与连接体', '必须严格同专题');
    if (entry.role === 'target') {
      assert.equal(entry.meta.leadModel, '传送带');
    } else {
      assert.notEqual(entry.meta.leadModel, '传送带', '干扰题主角模型必须不同');
    }
    assert.equal(entry.blind.leadModel, undefined, '混排裸题载荷不得含模型标签');
  }
});

console.log('\n[3] 引擎 B · 明牌用刀（单点动作抽取 + 复用池绝不写 fullDone=true）');
t('优先命中 supportModels + 带原图题优先 + 难度门槛生效', () => {
  const pool = [
    makeReserve('a1', { leadModel: '带电粒子在复合场运动', supportModels: ['磁场找圆心'], difficulty: 3, withImg: false }),
    makeReserve('a2', { leadModel: '带电粒子在磁场圆周', supportModels: ['磁场找圆心'], difficulty: 2, withImg: true }),
    makeReserve('a3', { leadModel: '导轨棒与线框', supportModels: ['磁场找圆心'], difficulty: 5, withImg: true }),
    makeReserve('a4', { leadModel: '斜面滑块', supportModels: ['受力分析'], difficulty: 2, withImg: true }),
  ];
  const res = selectActionDrillBatch(pool, {
    subject: 'physics',
    actionName: '磁场找圆心',
    maxDifficulty: 3,
    count: 6,
    rng: () => 0.1,
  });
  assert.equal(res.strictCount, 3);
  assert.equal(res.items[0].meta.id, 'a2', '符合难度且带原图的题应排首位');
  assert.equal(res.items[1].meta.id, 'a1', '同门槛无图题次之');
  assert.equal(res.items[2].meta.id, 'a3', '超难度题排在低难度同动作题之后');
  assert.ok(!res.items.some((x) => x.meta.id === 'a4'), '未命中动作的题不应混入');
});

t('动作特训与 60 秒盲测落位 bankUsagePool：只写 drilledActions + lastDrilledAt，绝不设 fullDone=true', () => {
  const now = 1_700_000_500_000;
  const next = commitPartialDrillSession(['a1', 'a2'], '磁场找圆心', { pool: {}, now });
  assert.equal(next.a1.fullDone, false);
  assert.equal(next.a2.fullDone, false);
  assert.deepEqual(next.a1.drilledActions, ['磁场找圆心']);
  assert.equal(next.a1.lastDrilledAt, now);
});

console.log('\n[4] 印刷级 A4 2×3 无提示画图纸与 390px 样式');
t('A4 2×3 精确输出 6 个等高格、极简眉题、零答案提示，CSS 锁定单页不跨页', () => {
  const items = [1, 2, 3, 4, 5, 6].map((n) =>
    makeReserve(`q${n}`, { leadModel: '带电粒子在磁场圆周', supportModels: ['磁场找圆心'], withImg: n <= 3 })
  );
  const html = buildActionSheet2x3PrintHtml(items, { actionName: '磁场找圆心', dateLabel: '2026/12/13' });
  const cellMatches = html.match(/class="pr-2x3-cell"/g) || [];
  assert.equal(cellMatches.length, 6, '必须严格输出 6 格（2列×3行）');
  assert.ok(html.includes('专题动作特训 · 磁场找圆心'));
  assert.ok(html.includes('2026/12/13'));
  assert.equal(html.includes('错误惯性链'), false, '无提示画图纸不得输出解析或坑点');
  assert.equal(html.includes('去壳核心骨架'), false, '无提示画图纸不得剧透答案骨架');

  const printCss = fs.readFileSync('./assets/css/print.css', 'utf8');
  assert.ok(printCss.includes('.pr-2x3-page'), 'print.css 缺少 2×3 单页容器');
  assert.ok(printCss.includes('grid-template-columns: repeat(2,'), 'print.css 必须为 2 列网格');
  assert.ok(printCss.includes('grid-template-rows: repeat(3,'), 'print.css 必须为 3 行网格');
  assert.ok(printCss.includes('height: 263mm'), 'print.css 必须锁定单页 A4 高度防止跨页溢出');

  const trainCss = fs.readFileSync('./assets/css/train.css', 'utf8');
  assert.ok(trainCss.includes('@media (max-width: 560px)'));
});

console.log(`\n通过 ${pass} 项断言`);
if (pass < 6) {
  console.error(`断言数低于预期：${pass}`);
  process.exitCode = 1;
}
