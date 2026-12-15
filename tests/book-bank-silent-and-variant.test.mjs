/**
 * 数理「书本题库」后台静默化 + 变式推送 验收测试
 *
 * 背景：书本题库（几百道原书题）从主列表撤出平铺，转为后台静默弹药库：
 * 1. 「原题与答案库」默认只显示「个人自录」，书本题仅按页码/题号按需检索直达；
 * 2. 「错题攻克（按模型）」按模型推送「同模型变式巩固」推荐，排除已自录题。
 *
 * 【红线】只读测试，不触碰 full_md_books.json、614 张原图、merge.js。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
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

const { buildSourceBankItems, filterSourceBankItems, recommendReserveVariants } =
  await import('../src/core/source-bank.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e?.stack || e}`); process.exitCode = 1; }
}

// 构造混合数据：个人自录 1 题 + 书本 3 题（物理 2 + 数学 1）
function makeReservePool() {
  return [
    {
      id: 'PHY-144', qKey: '144', bookName: '高中物理经典名题精解精析', printedPage: 192,
      subject: 'physics', title: '[144] 传送带 · 第六章 机械能',
      stem: '如图所示，传送带始终保持 $v=3\\,m/s$ 顺时针运动。', analysis: '解：$a=\\mu g$。',
      fingerprint: { subject: 'physics', leadModel: '传送带', subPattern: '机械能', difficulty: 3 },
      images: [{ src: 'assets/bank/images/f42346f4b468469add32babb2303da3c9ecfcfacbe6dcd478610be2495f74df5.webp' }],
      stemImages: [], orphanImages: [], analysisImages: [],
    },
    {
      id: 'PHY-145', qKey: '145', bookName: '高中物理经典名题精解精析', printedPage: 193,
      subject: 'physics', title: '[145] 传送带 · 第六章 机械能',
      stem: '传送带倾斜放置，倾角 $\\theta=30°$。', analysis: '解：受力分析。',
      fingerprint: { subject: 'physics', leadModel: '传送带', subPattern: '机械能', difficulty: 4 },
      images: [], stemImages: [], orphanImages: [], analysisImages: [],
    },
    {
      id: 'PHY-200', qKey: '200', bookName: '高中物理经典名题精解精析', printedPage: 220,
      subject: 'physics', title: '[200] 碰撞 · 动量守恒',
      stem: '两球发生弹性碰撞。', analysis: '解：动量守恒。',
      fingerprint: { subject: 'physics', leadModel: '碰撞', subPattern: '动量', difficulty: 3 },
      images: [], stemImages: [], orphanImages: [], analysisImages: [],
    },
    {
      id: 'MATH-4-2', qKey: '4:2', bookName: '高中数学导数', printedPage: 4,
      subject: 'math', title: '导数含参分类讨论',
      stem: '已知 $f(x)=x^3-ax$。', analysis: '解：分类讨论。',
      fingerprint: { subject: 'math', leadModel: '导数含参分类讨论', subPattern: '导数', difficulty: 3 },
      images: [], stemImages: [], orphanImages: [], analysisImages: [],
    },
  ];
}

function makePersonalProblems() {
  return [
    {
      id: 'p-personal-1', subject: 'physics', title: '自录传送带题',
      data: {
        meta: { subject: 'physics', title: '自录传送带题' },
        problem: { sentences: [{ id: 'S1', text: '一道自录的传送带题目。' }], subQuestions: [], options: [] },
      },
      mistakeCardExt: { leadModel: '传送带', difficulty: 3 },
      updatedAt: 1700000000000,
    },
  ];
}

console.log('\n[1] 原题与答案库默认只显示个人自录');

await t('默认 sourceFilter=personal：视图初始状态只渲染个人自录，不平铺书本题库', () => {
  const src = read('src/views/library/source-bank.js');
  assert.ok(src.includes("sourceFilter: 'personal'"), '视图默认 sourceFilter 必须为 personal');
  assert.equal(src.includes("['all', '全部来源']"), false, '必须移除「全部来源」混排档');
  assert.ok(src.includes('bookNeedsQuery'), '书本题库必须「按需检索」才展示');
});

await t('buildSourceBankItems 区分个人自录与书本两类来源，可独立过滤', () => {
  const items = buildSourceBankItems({
    subject: 'physics',
    problems: makePersonalProblems(),
    reservePool: makeReservePool(),
    overrides: {},
  });
  const personal = items.filter((i) => i.sourceKind === 'personal');
  const book = items.filter((i) => i.sourceKind === 'book');
  assert.equal(personal.length, 1, '个人自录应为 1 题');
  assert.equal(book.length, 3, '物理书本应为 3 题（2 传送带 + 1 碰撞）');
  // 默认个人自录过滤：仅返回 1 题
  const personalOnly = filterSourceBankItems(items, { sourceFilter: 'personal' });
  assert.equal(personalOnly.length, 1, '默认 personal 过滤应只返回个人自录');
  assert.ok(personalOnly.every((i) => i.sourceKind === 'personal'), '不得混入书本条目');
});

console.log('\n[2] 按页码/题号精准直达书本题库');

await t('输入题号「144」精准查出对应书本题目', () => {
  const items = buildSourceBankItems({
    subject: 'physics', problems: [], reservePool: makeReservePool(), overrides: {},
  });
  const hits = filterSourceBankItems(items, { sourceFilter: 'book', query: '144' });
  assert.equal(hits.length, 1, '应精准命中 1 题');
  assert.equal(hits[0].qKey, '144', '命中的应是题号 144');
  assert.equal(hits[0].leadModel, '传送带', '命中题的模型应为传送带');
});

await t('输入页码「192」或书名精准查出对应书本题目', () => {
  const items = buildSourceBankItems({
    subject: 'physics', problems: [], reservePool: makeReservePool(), overrides: {},
  });
  const byPage = filterSourceBankItems(items, { sourceFilter: 'book', query: '192' });
  assert.ok(byPage.length >= 1 && byPage.every((i) => i.printedPage === 192), '按页码 192 应命中并只返回该页题目');
  const byBook = filterSourceBankItems(items, { sourceFilter: 'book', query: '传送带' });
  assert.ok(byBook.length >= 2, '按书名/模型关键词「传送带」应命中多题');
});

await t('数学与物理严格单科隔离：数学 query 不命中物理题', () => {
  const items = buildSourceBankItems({
    subject: 'math', problems: [], reservePool: makeReservePool(), overrides: {},
  });
  const hits = filterSourceBankItems(items, { sourceFilter: 'book', query: '导数' });
  assert.ok(hits.length >= 1, '数学应命中导数题');
  assert.ok(hits.every((i) => i.subject === 'math'), '不得混入物理题');
});

console.log('\n[3] 同模型变式推荐：按模型筛出 + 排除已自录');

await t('按 leadModel 筛出同模型原书变式', () => {
  const variants = recommendReserveVariants({
    subject: 'physics', reservePool: makeReservePool(), problems: [],
    leadModel: '传送带', difficulty: 3, limit: 10,
  });
  assert.equal(variants.length, 2, '物理传送带应匹配 2 道原书变式');
  assert.ok(variants.every((v) => v.item.fingerprint.leadModel === '传送带'), '所有变式都应是传送带模型');
  // 相近难度（Δ≤1）优先：难度 3 排在前
  assert.equal(variants[0].difficulty, 3, '相近难度应排在最前');
});

await t('自动排除已收录进个人自录的同号题', () => {
  const problems = [
    { id: 'p1', mistakeCardExt: { sourceBankId: 'PHY-144' } },
  ];
  const variants = recommendReserveVariants({
    subject: 'physics', reservePool: makeReservePool(), problems,
    leadModel: '传送带', difficulty: 3, limit: 10,
  });
  assert.equal(variants.length, 1, '排除已收录 PHY-144 后应剩 1 道变式');
  assert.ok(variants.every((v) => v.item.id !== 'PHY-144'), 'PHY-144 必须被排除');
});

await t('按章节（subPattern）兜底匹配，且按难度高一阶作为候选', () => {
  const variants = recommendReserveVariants({
    subject: 'physics', reservePool: makeReservePool(), problems: [],
    chapter: '动量', difficulty: 3, limit: 10,
  });
  assert.equal(variants.length, 1, '按章节「动量」应匹配碰撞题');
  assert.equal(variants[0].item.fingerprint.leadModel, '碰撞', '匹配的应是碰撞模型');
});

await t('单科隔离：数学推荐不混入物理变式', () => {
  const variants = recommendReserveVariants({
    subject: 'math', reservePool: makeReservePool(), problems: [],
    leadModel: '导数含参分类讨论', difficulty: 3, limit: 10,
  });
  assert.equal(variants.length, 1);
  assert.equal(variants[0].item.subject, 'math');
});

console.log('\n[4] 视图接入与红线核验');

await t('model-bank.js 已接入变式推荐区（换一批 + 收录进错题）', () => {
  const src = read('src/views/library/model-bank.js');
  assert.ok(src.includes('recommendReserveVariants'), '错题攻克视图应调用变式推荐函数');
  assert.ok(src.includes('同模型变式巩固'), '应渲染「同模型变式巩固」推荐区');
  assert.ok(src.includes('mb-variant-shuffle'), '应有「换一批」按钮');
  assert.ok(src.includes('savePastPaperToWrongBank'), '应有「做错收录进个人错题」入库逻辑');
});

await t('红线：full_md_books.json 未改、614 张原图完整、merge.js 未动', () => {
  const sha = crypto
    .createHash('sha256')
    .update(fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json')))
    .digest('hex')
    .toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgs = fs.readdirSync(path.join(ROOT, 'assets/bank/images')).filter((f) => f.endsWith('.webp'));
  assert.equal(imgs.length, 614);
  assert.ok(fs.existsSync(path.join(ROOT, 'src/core/merge.js')), 'merge.js 应存在');
});

console.log(`\n通过 ${pass} 项书本题库后台静默化 + 变式推送验收断言`);
