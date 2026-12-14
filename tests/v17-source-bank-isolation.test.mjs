/**
 * V1.7 终稿规范专项验收单元测试：
 * 1. 顶栏 5 项主导航 + 手机端 5 宫格吸底栏 + 模型错题库彻底去套娃、修溢出、单科统一口径；
 * 2. 首页方案二对称布局 + 严格单科隔离直达（彻底消除物数混排）；
 * 3. 原题与答案库（整合书本题+个人自录题、「仅存入原题与答案库」不占水位、一键转入错题本、补图/改答案覆盖层、勾选出 A4 练习纸）；
 * 4. 614 张原图全链路解析（修复 `[144] 传送带 · 第六章 机械能` 等老题无图根因）+ 彻底清除伪造占位小问。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { TOPBAR_SPACES, resolveActiveSpace } from '../src/components/topbar.js';
import {
  isFakePlaceholderSubQuestion,
  filterRealSubQuestions,
} from '../src/core/text-clean.js';
import {
  normalizeBankImageSrc,
  extractInlineImageRefs,
  collectReserveStemImages,
  findMatchingReserveItem,
  resolveProblemStemImages,
} from '../src/core/image-resolver.js';
import {
  buildSourceBankItems,
  filterSourceBankItems,
  saveSourceBankOverride,
  loadSourceBankOverrides,
  buildSourceBankA4PrintHtml,
} from '../src/core/source-bank.js';
import { saveQuickMistakeCard, promoteArchiveProblemToWrongBank } from '../src/core/quick-capture.js';
import { buildModelIndex } from '../src/core/mistake-card.js';
import { computeGlobalCounts, inspectTrainingItemMeta } from '../src/core/train-engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function makeMemStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`  ✓ ${name}`);
  passed += 1;
}

console.log('\n[1] 顶栏 5 项主导航 + 手机 5 宫格 + 模型错题库去冗余与防溢出');
await test('顶栏升级为 5 项清晰胶囊导航，移动端同步 5 宫格；模型错题库清除套娃选项卡与重复认知自测本按钮', () => {
  assert.deepEqual(
    TOPBAR_SPACES.map((s) => s.label),
    ['首页', '今日训练', '模型错题库', '认知自测本', '复盘统计']
  );
  assert.deepEqual(
    TOPBAR_SPACES.map((s) => s.shortLabel),
    ['首页', '训练', '模型', '自测', '复盘']
  );
  assert.equal(resolveActiveSpace('#/library/bank?subject=math'), 'bank');
  assert.equal(resolveActiveSpace('#/library/bank?subject=physics&view=source'), 'bank');
  assert.equal(resolveActiveSpace('#/library/cards'), 'cards');
  assert.equal(resolveActiveSpace('#/library/bank?view=stats'), 'stats');

  const layoutCss = read('assets/css/layout.css');
  assert.ok(layoutCss.includes('grid-template-columns: repeat(5, minmax(0, 1fr))'), '手机吸底导航必须升级为紧凑 5 宫格');

  const libIdx = read('src/views/library/index.js');
  const bankSrc = read('src/views/library/model-bank.js');
  assert.equal(libIdx.includes('lib-tabs'), false, '模型错题库内不得再渲染二级套娃 tabNav');
  assert.equal(bankSrc.includes('mb-acards-link'), false, '模型错题库右侧不得残留重复的「认知自测本 (N)」按钮');
  assert.ok(bankSrc.includes('错题攻克（按模型）') && bankSrc.includes('原题与答案库'), '顶部需具备简洁双视图切换');
  assert.equal(bankSrc.includes("['all', '全部']"), false, '模型错题库左侧边栏必须彻底移除「全部（物数混排）」选项');
});

console.log('\n[2] 首页方案二对称布局 + 严格单科隔离直达');
await test('首页语文 3 项、数学/物理 100% 对称 3 项直达单科专属路由，无物数混排', () => {
  const homeSrc = read('src/views/home.js');
  assert.ok(homeSrc.includes('文言文精读') && homeSrc.includes('现代文精读') && homeSrc.includes('写作'));
  assert.equal(homeSrc.includes('结构对比阅读'), false, '首页须移除「结构对比阅读」入口');
  assert.equal(homeSrc.includes('home-compare'), false, '首页须移除 home-compare 入口');
  assert.equal(homeSrc.includes('layer=compare'), false, '首页须移除结构对比阅读跳转链接');
  assert.ok(homeSrc.includes('条件转化与模型拆解') && homeSrc.includes('过程建模与临界分析'));
  assert.ok(homeSrc.includes('#/library/bank?subject=math'));
  assert.ok(homeSrc.includes('#/library/bank?subject=math&view=source'));
  assert.ok(homeSrc.includes('#/train/action?subject=math'));
  assert.ok(homeSrc.includes('#/library/bank?subject=physics'));
  assert.ok(homeSrc.includes('#/library/bank?subject=physics&view=source'));
  assert.ok(homeSrc.includes('#/train/action?subject=physics'));

  // 2×2 四学科卡片顺序：物理 → 数学 → 语文 → 英语（桌面按行填充 / 手机单列同 DOM 顺序）
  const subjectTitles = [...homeSrc.matchAll(/title: '(物理|数学|语文|英语)'/g)].map((m) => m[1]);
  const englishIdx = homeSrc.indexOf("'英语'");
  assert.deepEqual(subjectTitles.slice(0, 3), ['物理', '数学', '语文'], '首页三张学科卡应按物理/数学/语文的 DOM 顺序渲染');
  assert.ok(englishIdx > homeSrc.indexOf("title: '语文'"), '英语卡须排在三张学科卡之后，构成第二行右侧');
  assert.ok(read('assets/css/home.css').includes('grid-template-columns: repeat(2, minmax(0, 1fr))'), '桌面端须保持 2 列网格');
  assert.ok(read('assets/css/home.css').includes('grid-template-columns: minmax(0, 1fr)'), '≤640px 须降为单列竖排');

  const trainSrc = read('src/views/train/index.js');
  assert.ok(trainSrc.includes('action-subject-banner'), '动作特训需明确提示当前锁定单科标题');
});

console.log('\n[3] 原题与答案库：单科隔离、仅留档不占水位、一键转错题本、补图/改答案与 A4 练习纸');
await test('仅存入原题与答案库（archiveOnly）不占错题攻克水位；一键加入错题本后同步入 1/7/30 复习轨', async () => {
  const mem = { problems: new Map(), images: new Map(), reviews: new Map() };
  const fakeDb = {
    async get(store, key) { return mem[store]?.get(key) || null; },
    async put(store, val) { mem[store].set(val.id || val.problemId, val); return val; },
    async saveProblem(data, opts = {}) {
      const rec = {
        id: data.meta.id,
        title: data.meta.title,
        subject: data.meta.subject,
        source: data.meta.source,
        ocrText: opts.ocrText || '',
        files: opts.files || [],
        isReserve: false,
        data,
        mistakeCardExt: data.mistakeCardExt,
      };
      mem.problems.set(rec.id, rec);
      mem.reviews.set(rec.id, { problemId: rec.id, inReview: true, round: 0, totalRounds: 3, nextDue: Date.now() });
      return rec;
    },
  };

  // 1) 仅存入原题与答案库（暂不记错题）
  const archived = await saveQuickMistakeCard(
    {
      subject: 'math',
      title: '导数隐零点好题收藏',
      stem: '已知函数 $f(x)=e^x - ax - 1$，证明当 $a>1$ 时存在唯一零点。',
      leadModel: '隐零点设而不求',
      originalAnalysis: '> 设 $f\'(x_0)=0$ 得 $e^{x_0}=a$，代回化简即可。',
      archiveOnly: true,
    },
    { dbRef: fakeDb, now: 1700000000000 }
  );
  assert.equal(archived.sourceArchiveOnly, true);
  assert.equal(archived.data.problem.subQuestions.length, 0, '严禁自动拼接伪造占位小问');

  // 确认不占错题库水位与全局错题计数
  const mathProblems = [...mem.problems.values()];
  const modelIdxBefore = buildModelIndex(mathProblems, { subject: 'math', status: 'active' });
  assert.equal(modelIdxBefore.statusCounts.active, 0, '仅存原题与答案库不得占用攻克中水位');
  assert.equal(computeGlobalCounts({ problems: mathProblems }).fgProblemCount, 0);
  assert.equal(mem.reviews.get(archived.id)?.inReview, false, '仅留档题目不得进入待复习队列');

  // 原题与答案库中可见（严格单科隔离：数学有、物理无）
  const reserveMock = [
    {
      id: 'PHY-144',
      subject: 'physics',
      bookName: '高中物理经典名题精解精析',
      printedPage: 192,
      qKey: '144',
      title: '[144] 传送带 · 第六章 机械能',
      stem: '如图所示，传送带始终保持 $v=3\\,m/s$ 顺时针运动。',
      analysis: '<!--第192页-->\n> 解：$a=\\mu g=1.5\\,m/s^2$。',
      fingerprint: { subject: 'physics', leadModel: '传送带', difficulty: 3 },
      images: [{ src: 'assets/bank/images/f42346f4b468469add32babb2303da3c9ecfcfacbe6dcd478610be2495f74df5.webp' }],
      stemImages: [],
      orphanImages: [{ src: 'assets/bank/images/f42346f4b468469add32babb2303da3c9ecfcfacbe6dcd478610be2495f74df5.webp' }],
      analysisImages: [],
    },
  ];
  const mathItems = buildSourceBankItems({ subject: 'math', problems: mathProblems, reservePool: reserveMock, overrides: {} });
  const physItems = buildSourceBankItems({ subject: 'physics', problems: mathProblems, reservePool: reserveMock, overrides: {} });
  assert.equal(mathItems.length, 1);
  assert.equal(mathItems[0].sourceKind, 'personal');
  assert.equal(mathItems[0].inWrongBank, false);
  assert.equal(physItems.length, 1);
  assert.equal(physItems[0].sourceKind, 'book');
  assert.equal(physItems[0].stemImages.length, 1, '书本题 orphanImages 必须完整保留不丢图');

  // 2) 一键加入错题本 → 立即进入模型错题库与 1/7/30 复习轨
  await promoteArchiveProblemToWrongBank(archived, { dbRef: fakeDb, now: 1700000100000 });
  const updatedList = [...mem.problems.values()];
  const modelIdxAfter = buildModelIndex(updatedList, { subject: 'math', status: 'active' });
  assert.equal(modelIdxAfter.statusCounts.active, 1, '一键加入错题本后必须进入攻克中水位');
  assert.equal(mem.reviews.get(archived.id)?.inReview, true);
  assert.equal(mem.reviews.get(archived.id)?.reviewTrack, 'retrieval_1_7_30');

  // 3) 书本题「补图 / 改答案」本地覆盖层 + 筛选 + A4 练习纸生成非空且含原图
  const storage = makeMemStorage();
  saveSourceBankOverride('PHY-144', { originalAnalysis: '补充解析：$t = 2.5\\,s$' }, storage);
  const physItems2 = buildSourceBankItems({
    subject: 'physics',
    problems: updatedList,
    reservePool: reserveMock,
    overrides: loadSourceBankOverrides(storage),
  });
  assert.ok(physItems2[0].originalAnalysis.includes('$t = 2.5\\,s$'));
  const hitSearch = filterSourceBankItems(physItems2, { sourceFilter: 'book', query: '144' });
  assert.equal(hitSearch.length, 1);
  const a4Html = buildSourceBankA4PrintHtml(hitSearch, { subject: 'physics', includeAnswers: true });
  assert.ok(a4Html.includes('f42346f4b468469add32babb2303da3c9ecfcfacbe6dcd478610be2495f74df5.webp'), 'A4 练习纸必须包含高清原图');
  assert.ok(a4Html.includes('参考答案与解析'), 'A4 练习纸支持卷尾附答案解析');
});

console.log('\n[4] 全链路修通 614 张原图（含 [144] 传送带）与彻底清除伪造占位小问');
await test('真实 full_md_books.json 中 [144] 传送带原图 100% 精准回查解析，且伪造占位小问彻底清除', () => {
  // 1) 路径映射与内联 Markdown/HTML 图提取
  assert.equal(
    normalizeBankImageSrc('./assets/bank/phy_raw/f42346f4b468469add32babb2303da3c9ecfcfacbe6dcd478610be2495f74df5.jpg'),
    'assets/bank/images/f42346f4b468469add32babb2303da3c9ecfcfacbe6dcd478610be2495f74df5.webp'
  );
  const inlineRefs = extractInlineImageRefs('题干 ![]( ./assets/bank/phy_raw/f42346f4b468469add32babb2303da3c9ecfcfacbe6dcd478610be2495f74df5.jpg ) 与 <img src="/assets/bank/images/00000000000000000000000000000001.webp">');
  assert.equal(inlineRefs.length, 2);
  assert.equal(inlineRefs[0].src, 'assets/bank/images/f42346f4b468469add32babb2303da3c9ecfcfacbe6dcd478610be2495f74df5.webp');

  // 2) 用真实 full_md_books.json 里的 [144] 传送带验证老入库错题回查原图
  const rawBank = JSON.parse(read('assets/bank/full_md_books.json'));
  const books = Array.isArray(rawBank) ? rawBank : (rawBank.books || rawBank.bookPackages || Object.values(rawBank));
  const phyBook = books.find((b) => b?.questionMeta?.['144']);
  assert.ok(phyBook, 'full_md_books.json 中应包含题 144');
  const q144 = phyBook.questionMeta['144'];
  const mockPool = [{
    id: q144.id,
    qKey: '144',
    bookName: phyBook.bookName,
    printedPage: 192,
    subject: 'physics',
    title: q144.title,
    source: q144.source,
    images: q144.images,
    stemImages: [],
    orphanImages: q144.images,
    analysisImages: [],
    fingerprint: q144.fingerprint,
  }];

  // 模拟老版本入库、未保存 stemImages 与 sourceBankId 的 [144] 错题
  const legacy144 = {
    id: 'prob-old-144',
    subject: 'physics',
    title: '[144] 传送带 · 第六章 机械能',
    data: {
      meta: { id: 'prob-old-144', subject: 'physics', title: '[144] 传送带 · 第六章 机械能' },
      problem: {
        sentences: [{ id: 'S1', text: '如图所示，传送带始终保持 $v=3\\,m/s$ 的速度顺时针运动。' }],
        subQuestions: [
          { id: 'Q1', text: '请独立完成审题拆解与作答，再核对参考思路。' },
          { id: 'Q2', text: '求物体从左端运动到右端的时间；' },
        ],
      },
    },
    mistakeCardExt: { leadModel: '传送带' },
  };

  const matched = findMatchingReserveItem(legacy144, mockPool);
  assert.equal(matched?.id, q144.id);
  const resolvedImgs = resolveProblemStemImages(legacy144, { reservePool: mockPool });
  assert.equal(resolvedImgs.length, 1);
  assert.equal(resolvedImgs[0].src, 'assets/bank/images/f42346f4b468469add32babb2303da3c9ecfcfacbe6dcd478610be2495f74df5.webp');
  assert.ok(fs.existsSync(path.join(ROOT, resolvedImgs[0].src)), '解析出的 .webp 原图文件必须真实存在');

  // 3) 伪造占位小问彻底清除（真小问保留）
  assert.equal(isFakePlaceholderSubQuestion('请独立完成审题拆解与作答，再核对参考思路。'), true);
  assert.equal(isFakePlaceholderSubQuestion('(1) 请独立完成审题拆解与作答，再核对参考思路。'), true);
  assert.equal(isFakePlaceholderSubQuestion('先 60 秒独立确定模型与第一刀，再对照双链复盘。'), true);
  assert.equal(isFakePlaceholderSubQuestion('求物体从左端运动到右端的时间；'), false);

  const realSubQs = filterRealSubQuestions(legacy144.data.problem.subQuestions);
  assert.equal(realSubQs.length, 1);
  assert.equal(realSubQs[0].text, '求物体从左端运动到右端的时间；');

  // 裸题快辨元数据也不再携带伪造小问
  const trainMeta = inspectTrainingItemMeta(legacy144);
  assert.equal(trainMeta.subQuestions.length, 1);
  assert.equal(trainMeta.subQuestions[0].includes('请独立完成审题拆解'), false);

  // 4) 红线复核：full_md_books.json SHA256 与 614 张 .webp 原图零改动
  const bankBuf = fs.readFileSync(path.join(ROOT, 'assets/bank/full_md_books.json'));
  const sha = crypto.createHash('sha256').update(bankBuf).digest('hex').toUpperCase();
  assert.equal(sha, 'CAC2A631CFCFB1B41DB6B9292CEAF54493740FE150C7F80ED4579F2FB957D00F');
  const imgCount = fs.readdirSync(path.join(ROOT, 'assets/bank/images')).filter((f) => f.endsWith('.webp')).length;
  assert.equal(imgCount, 614);
});

console.log(`\n通过 ${passed} 项 V1.7 五项顶栏、单科隔离、原题与答案库、614原图修通与去占位句验收断言`);
